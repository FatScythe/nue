import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { BaseRepository } from '@libs/database/drizzle/base.repository';
import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import * as schema from '@libs/database/drizzle/schemas';
import {
  IDX_SINGLE_HQ_OFFICES_TENANT,
  IDX_UNIQUE_OFFICE_CODE,
  Offices,
} from '@libs/database/drizzle/schemas';
import { DBTransaction } from '@libs/database/drizzle/types';
import { CoreException } from '@libs/common';

import { extractPgError, PgErrorCode } from '../../pg.error';

@Injectable()
export class OfficeRepository extends BaseRepository<typeof Offices> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, Offices);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'OFR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'OFFICE',
    });
  }

  async transformAndValidate(
    data: typeof Offices.$inferInsert,
  ): Promise<typeof Offices.$inferInsert> {
    const { tenantId, name, code, createdBy } = data;

    if (!tenantId) {
      throw this.buildError({
        message: 'tenant ID is required to create an office',
      });
    }

    if (!code) {
      throw this.buildError({
        message: 'office code is required',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!name) {
      throw this.buildError({
        message: 'office name is required',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!createdBy) {
      throw this.buildError({
        message: 'creator required',
      });
    }

    const now = new Date();

    return {
      ...data,
      name: name.trim(),
      code: code.trim(),
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Find office by unique tenant ID and GL code combination.
   */
  async findByCode(
    tenantId: number,
    code: string,
    tx?: DBTransaction,
  ): Promise<typeof Offices.$inferSelect | null> {
    const client = this.getClient(tx);

    const result = await client
      .select()
      .from(Offices)
      .where(and(eq(Offices.tenantId, tenantId), eq(Offices.code, code.trim())))
      .limit(1);

    return result[0] || null;
  }

  protected override throwDbError(
    error: unknown,
    payload?: Record<string, any>,
  ): never {
    if (error instanceof CoreException) {
      throw error;
    }

    const { pgCode, pgConstraint } = extractPgError(error);

    if (pgCode === PgErrorCode.UniqueViolation) {
      if (pgConstraint === IDX_SINGLE_HQ_OFFICES_TENANT) {
        throw this.buildError({
          message: 'A head office already exists',
          code: 'UNIQUE_OFFICE_HQ',
          details: {},
          httpStatus: HttpStatus.CONFLICT,
        });
      }

      if (pgConstraint === IDX_UNIQUE_OFFICE_CODE) {
        throw this.buildError({
          message: `Office code ${payload?.code} already exists for this tenant`,
          code: 'UNIQUE_OFFICE_CODE',
          details: { code: payload?.code },
          httpStatus: HttpStatus.CONFLICT,
        });
      }

      throw this.buildError({
        message: 'Duplicate office record',
        code: 'DUPLICATE_OFFICE',
        httpStatus: HttpStatus.CONFLICT,
        details: { pgCode, pgConstraint },
      });
    }

    this.handleBaseDbError(error, payload);
  }
}
