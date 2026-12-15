import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';

import { BaseRepository } from '@libs/database/drizzle/base.repository';
import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { AccountStatus } from '@libs/database/drizzle/enums';
import * as schema from '@libs/database/drizzle/schemas';
import {
  Accounts,
  LoanDetails,
  SavingsDetails,
} from '@libs/database/drizzle/schemas';
import { DbErrorPayload, DBTransaction } from '@libs/database/drizzle/types';
import { CoreException } from '@libs/common';

import {
  throwAccountPgError,
  throwLoanDetailPgError,
  throwSavingsDetailPgError,
} from '../../pg.error';

@Injectable()
export class AccountRepository extends BaseRepository<typeof Accounts> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, Accounts);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'ACR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'ACCOUNT',
    });
  }

  async createSavingDetails(
    data: typeof SavingsDetails.$inferInsert,
    tx?: DBTransaction,
  ): Promise<typeof SavingsDetails.$inferSelect | null> {
    try {
      const db = tx || this.db;
      const { accountId, tenantId } = data;

      if (!tenantId)
        throw this.buildError({
          message: 'tenant id is required to open a savings account',
        });

      if (!accountId)
        throw this.buildError({ message: 'parent account id is required' });

      const result = await db.insert(SavingsDetails).values(data);

      return result[0] || null;
    } catch (error) {
      return throwSavingsDetailPgError(error, data, { layer: 'REPOSITORY' });
    }
  }

  async createLoanDetails(
    data: typeof LoanDetails.$inferInsert,
    tx?: DBTransaction,
  ): Promise<typeof LoanDetails.$inferSelect | null> {
    try {
      const db = tx || this.db;
      const { accountId, tenantId } = data;

      if (!tenantId)
        throw this.buildError({
          message: 'tenant id is required to open a loan account',
          code: 'ASRL',
        });

      if (!accountId)
        throw this.buildError({
          message: 'parent account id is required',
          code: 'ASRL',
        });

      const result = await db.insert(LoanDetails).values(data);

      return result[0] || null;
    } catch (error) {
      return throwLoanDetailPgError(error, data, { layer: 'REPOSITORY' });
    }
  }

  async transformAndValidate(
    data: typeof Accounts.$inferInsert,
  ): Promise<typeof Accounts.$inferInsert> {
    const {
      tenantId,
      productId,
      customerId,
      accountNumber,
      accountName,
      createdBy,
    } = data;

    if (!tenantId)
      throw this.buildError({
        message: 'tenant id is required to open an account',
      });

    if (!productId)
      throw this.buildError({
        message:
          'product id is required. Every account must belong to a product',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });

    if (!customerId)
      throw this.buildError({
        message: 'customer id is required to link this account',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });

    if (!createdBy)
      throw this.buildError({ message: 'creator user id is required' });

    if (!accountNumber || accountNumber?.length < 10) {
      throw this.buildError({
        message: 'Account number must be at least 10 digits',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const now = new Date();

    return {
      ...data,
      id: uuidv7(),
      ...(accountName && { accountName: accountName.toUpperCase().trim() }),
      status: data.status || AccountStatus.PendingApproval,
      lienAmount: data.lienAmount || 0n,
      bookBalance: data.bookBalance || 0n,
      createdAt: now,
      updatedAt: now,
    };
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwAccountPgError(error, payload, { layer: 'REPOSITORY' });
  }
}
