import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, isNull, SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DBClient } from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';
import { updateMetaData } from '@libs/common';

import { throwLibModuleError } from '../utils';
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
    const {
      message,
      code = 'GMSC',
      httpStatus = HttpStatus.BAD_REQUEST,
      details,
    } = data;
    return throwLibModuleError({
      code,
      message,
      module: 'MISC',
      httpStatus,
      details,
    });
  }

  async upsertLoopEntry(data: UpsertLoopEntryInput, tx: DBClient) {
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
