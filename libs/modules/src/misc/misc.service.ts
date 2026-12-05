import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, isNull, SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DbClient, Offices } from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';
import { CoreException, updateMetaData } from '@libs/common';

import { METADATA_TARGET_CONFIG, UpsertLoopEntryInput } from './misc.typings';

@Injectable()
export class GMiscService {
  private readonly KNOWN_KYC_KEYS = new Set([
    'bvn',
    'nin',
    'tin',
    'rcNumber',
    'rc_number',
  ]);

  constructor() {}

  // centralize CoreException construction with fixed layer/module metadata...
  private throwError(data: {
    message: string;
    code?: string;
    httpStatus?: HttpStatus;
    details?: Record<string, unknown>;
  }): never {
    const { message, code, httpStatus, details } = data;
    throw new CoreException({
      code: code ?? 'GMS',
      message,
      layer: 'LIB',
      module: 'MISC',
      httpStatus: httpStatus ?? HttpStatus.BAD_REQUEST,
      details,
    });
  }

  async resolveOfficeId(
    dbClient: DbClient,
    tenantId: number,
    officeId: number | null,
  ): Promise<number> {
    // verify explicit office belongs to tenant...
    if (officeId !== null) {
      const [office] = await dbClient
        .select({ id: Offices.id })
        .from(Offices)
        .where(
          and(
            eq(Offices.id, officeId),
            eq(Offices.tenantId, tenantId),
            isNull(Offices.deletedAt),
          ),
        )
        .limit(1);

      if (!office) {
        this.throwError({
          message: 'invalid office identifier',
          code: 'INVALID_OFFICE_ID',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { officeId },
        });
      }

      return office.id;
    }

    // default to tenant head office...
    const [headOffice] = await dbClient
      .select({ id: Offices.id })
      .from(Offices)
      .where(
        and(
          eq(Offices.tenantId, tenantId),
          eq(Offices.isHeadOffice, true),
          isNull(Offices.deletedAt),
        ),
      )
      .limit(1);

    if (!headOffice) {
      this.throwError({
        message: 'head office not configured for tenant',
        code: 'HEAD_OFFICE_NOT_FOUND',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { tenantId },
      });
    }

    return headOffice.id;
  }

  async upsertLoopEntry(data: UpsertLoopEntryInput, tx: DbClient) {
    const dbClient = tx as unknown as NodePgDatabase<typeof schema>;
    const config = METADATA_TARGET_CONFIG[data.target];

    if (!config) {
      this.throwError({
        message: `Unsupported metadata target: ${data.target}`,
        code: 'INVALID_METADATA_TARGET',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { target: data.target },
      });
    }

    const entryName = data.name.trim();
    if (!entryName) {
      this.throwError({
        message: 'Loop entry name is required',
        code: 'INVALID_LOOP_ENTRY_NAME',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const filters: (SQL | undefined)[] = [
      eq(config.idColumn, data.recordId),
      eq(config.tenantIdColumn, data.tenantId),
    ];

    if (config.deletedAtColumn) {
      filters.push(isNull(config.deletedAtColumn));
    }

    const whereClause = and(...filters);

    const [existingRecord] = await dbClient
      .select({
        id: config.idColumn,
        metadata: config.metadataColumn,
        ...(config.officeIdColumn && { officeId: config.officeIdColumn }),
      })
      .from(config.table)
      .where(whereClause)
      .limit(1);

    if (!existingRecord) {
      this.throwError({
        message: `${data.target.slice(0, -1)} ${data.recordId} not found`,
        code: config.notFoundCode,
        httpStatus: HttpStatus.NOT_FOUND,
        details: { target: data.target, recordId: data.recordId },
      });
    }

    // Branch-scoped callers (data.officeId != null) can only access records in their own office
    if (data.officeId != null && existingRecord.officeId !== data.officeId) {
      this.throwError({
        message: 'record does not belong to the specified office',
        code: 'OFFICE_ACCESS_DENIED',
        httpStatus: HttpStatus.FORBIDDEN,
        details: {
          target: data.target,
          recordId: data.recordId,
          officeId: data.officeId,
        },
      });
    }

    const currentMetadata =
      (existingRecord.metadata as Record<string, unknown> | null) ?? {};

    const storeUnderKyc =
      data.target === 'customers' &&
      (data.isKyc === true || this.KNOWN_KYC_KEYS.has(entryName.toLowerCase()));

    // combine path/entry key + value with any additional body fields (e.g. { Nuban: "..." })...
    const incomingEntries: Record<string, unknown> = {
      [entryName]: data.value,
      ...(data.extraPayload ?? {}),
    };

    const patchEntries: Record<string, unknown> = storeUnderKyc
      ? {
          kyc: {
            ...((currentMetadata.kyc as Record<string, unknown> | undefined) ??
              {}),
            ...incomingEntries,
          },
        }
      : incomingEntries;

    const updatedMetadata = updateMetaData<Record<string, unknown>>(
      currentMetadata,
      patchEntries,
    );

    const [updatedRecord] = await dbClient
      .update(config.table)
      .set({
        metadata: updatedMetadata,
        updatedAt: new Date(),
      } as Partial<typeof config.table.$inferInsert>)
      .where(whereClause)
      .returning();

    if (!updatedRecord) {
      this.throwError({
        message: `Unable to update ${data.target} loop entry`,
        code: config.updateFailedCode,
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
        details: { target: data.target, recordId: data.recordId },
      });
    }

    return updatedRecord;
  }
}
