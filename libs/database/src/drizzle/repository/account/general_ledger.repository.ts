import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { v7 as uuidv7 } from 'uuid';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import { GeneralLedgers } from '@libs/database/drizzle/schemas';
import { DbErrorPayload, DBTransaction } from '@libs/database/drizzle/types';
import { CoreException } from '@libs/common';

import { GlStatus } from '../../enums';
import { throwGeneralLedgerPgError } from '../../pg.error';

@Injectable()
export class GeneralLedgerRepository extends BaseRepository<
  typeof GeneralLedgers
> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, GeneralLedgers);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'GLR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'GENERAL_LEDGER',
    });
  }

  async transformAndValidate(
    data: typeof GeneralLedgers.$inferInsert,
  ): Promise<typeof GeneralLedgers.$inferInsert> {
    const { tenantId, name, code, category, normalBalance, createdBy } = data;

    if (!tenantId) {
      throw this.buildError({
        message: 'Tenant ID is required to create a General Ledger account',
      });
    }

    if (!code) {
      throw this.buildError({
        message: 'GL Code is required for General Ledger account',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!name) {
      throw this.buildError({
        message: 'GL account name is required',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!category) {
      throw this.buildError({
        message: 'GL category is required',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!normalBalance) {
      throw this.buildError({
        message: 'Normal balance (DEBIT/CREDIT) is required',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!createdBy) {
      throw this.buildError({ message: 'Creator User ID is required' });
    }

    const now = new Date();

    return {
      ...data,
      id: data.id || uuidv7(),
      status: data.status || GlStatus.Active,
      name: name.trim(),
      code: code.trim(),
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Find GL account by unique tenant ID and GL code combination.
   */
  async findByCode(
    tenantId: number,
    code: string,
    tx?: DBTransaction,
  ): Promise<typeof GeneralLedgers.$inferSelect | null> {
    const client = this.getClient(tx);

    const result = await client
      .select()
      .from(GeneralLedgers)
      .where(
        and(
          eq(GeneralLedgers.tenantId, tenantId),
          eq(GeneralLedgers.code, code.trim()),
        ),
      )
      .limit(1);

    return result[0] || null;
  }

  /**
   * Fetch sub-GL accounts under a given parent GL account.
   */
  async findSubAccounts(
    tenantId: number,
    parentId: string,
    tx?: DBTransaction,
  ): Promise<(typeof GeneralLedgers.$inferSelect)[]> {
    const client = this.getClient(tx);

    return await client
      .select()
      .from(GeneralLedgers)
      .where(
        and(
          eq(GeneralLedgers.tenantId, tenantId),
          eq(GeneralLedgers.parentId, parentId),
        ),
      );
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwGeneralLedgerPgError(error, payload, { layer: 'REPOSITORY' });
  }
}
