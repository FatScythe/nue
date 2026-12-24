import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { AccountStatus } from '@libs/database/drizzle/enums';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import {
  Accounts,
  LoanDetails,
  SavingsDetails,
} from '@libs/database/drizzle/schemas';
import {
  DbErrorPayload,
  DBTransaction,
  InferSelect,
  RowLockConfig,
  RowLockMode,
} from '@libs/database/drizzle/types';
import { CoreException, isNumber } from '@libs/common';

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

  async findOneLoanDetail<S extends Record<string, any> = never>(
    options: {
      where?: SQL;
      selectFn?: (table: typeof LoanDetails) => S;
      lock?: RowLockMode;
      lockConfig?: RowLockConfig;
    },
    tx?: DBTransaction,
  ): Promise<
    | ([S] extends [never] ? typeof LoanDetails.$inferSelect : InferSelect<S>)
    | null
  > {
    try {
      const client = this.getClient(tx);
      const { where, selectFn, lock, lockConfig } = options;

      let baseQuery: any = selectFn
        ? client.select(selectFn(LoanDetails) as any).from(LoanDetails)
        : client.select().from(LoanDetails);

      if (where) baseQuery = baseQuery.where(where);

      if (lock && typeof baseQuery.for === 'function') {
        baseQuery = lockConfig
          ? baseQuery.for(lock, lockConfig)
          : baseQuery.for(lock);
      }

      const rows = await baseQuery.limit(1);

      return (rows[0] as any) ?? null;
    } catch (error) {
      return throwLoanDetailPgError(error, {}, { layer: 'REPOSITORY' });
    }
  }

  async findOneSavingsDetail<S extends Record<string, any> = never>(
    options: {
      where?: SQL;
      selectFn?: (table: typeof SavingsDetails) => S;
    },
    tx?: DBTransaction,
  ): Promise<
    | ([S] extends [never]
        ? typeof SavingsDetails.$inferSelect
        : InferSelect<S>)
    | null
  > {
    try {
      const client = this.getClient(tx);
      const { where, selectFn } = options;

      const baseQuery = selectFn
        ? client.select(selectFn(SavingsDetails) as any).from(SavingsDetails)
        : client.select().from(SavingsDetails);

      const rows = await (where ? baseQuery.where(where) : baseQuery).limit(1);

      return (rows[0] as any) ?? null;
    } catch (error) {
      return throwSavingsDetailPgError(error, {}, { layer: 'REPOSITORY' });
    }
  }

  async findAllLoanDetail<S extends Record<string, any> = never>(
    options: {
      where?: SQL;
      limit?: number;
      offset?: number;
      selectFn?: (table: typeof LoanDetails) => S;
      lock?: RowLockMode;
      lockConfig?: RowLockConfig;
    },
    tx?: DBTransaction,
  ): Promise<
    ([S] extends [never] ? typeof LoanDetails.$inferSelect : InferSelect<S>)[]
  > {
    try {
      const client = this.getClient(tx);
      const { where, selectFn, limit, offset, lock, lockConfig } = options;

      let baseQuery: any = selectFn
        ? client.select(selectFn(LoanDetails) as any).from(LoanDetails)
        : client.select().from(LoanDetails);

      if (where) baseQuery = baseQuery.where(where);

      if (isNumber(limit)) baseQuery = baseQuery.limit(limit);

      if (isNumber(offset)) baseQuery = baseQuery.offset(offset);

      if (lock && typeof baseQuery.for === 'function') {
        baseQuery = lockConfig
          ? baseQuery.for(lock, lockConfig)
          : baseQuery.for(lock);
      }

      const rows = await baseQuery;

      return rows;
    } catch (error) {
      return throwLoanDetailPgError(error, {}, { layer: 'REPOSITORY' });
    }
  }

  async findAllSavingsDetail<S extends Record<string, any> = never>(
    options: {
      where?: SQL;
      limit?: number;
      offset?: number;
      lock?: RowLockMode;
      lockConfig?: RowLockConfig;
      selectFn?: (table: typeof SavingsDetails) => S;
    },
    tx?: DBTransaction,
  ): Promise<
    ([S] extends [never]
      ? typeof SavingsDetails.$inferSelect
      : InferSelect<S>)[]
  > {
    try {
      const client = this.getClient(tx);
      const { where, selectFn, limit, offset, lock, lockConfig } = options;

      let baseQuery: any = selectFn
        ? client.select(selectFn(SavingsDetails) as any).from(SavingsDetails)
        : client.select().from(SavingsDetails);

      if (isNumber(limit)) baseQuery = baseQuery.limit(limit);

      if (isNumber(offset)) baseQuery = baseQuery.offset(offset);

      if (lock && typeof baseQuery.for === 'function') {
        baseQuery = lockConfig
          ? baseQuery.for(lock, lockConfig)
          : baseQuery.for(lock);
      }

      const rows = await baseQuery;

      return rows;
    } catch (error) {
      return throwSavingsDetailPgError(error, {}, { layer: 'REPOSITORY' });
    }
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

  async updateSavingDetails(
    where: SQL,
    data: Partial<typeof SavingsDetails.$inferInsert>,
    tx?: DBTransaction,
  ): Promise<typeof SavingsDetails.$inferSelect | null> {
    try {
      const client = this.getClient(tx);

      const results = await client
        .update(SavingsDetails)
        .set({
          ...data,
        })
        .where(where)
        .returning();

      if (!results || results.length === 0) {
        return null;
      }

      return results[0] ?? null;
    } catch (error) {
      return throwSavingsDetailPgError(error, data, { layer: 'REPOSITORY' });
    }
  }

  async updateLoanDetails(
    where: SQL,
    data: Partial<typeof LoanDetails.$inferInsert>,
    tx?: DBTransaction,
  ): Promise<typeof LoanDetails.$inferSelect | null> {
    try {
      const client = this.getClient(tx);

      const results = await client
        .update(LoanDetails)
        .set({
          ...data,
        })
        .where(where)
        .returning();

      if (!results || results.length === 0) {
        return null;
      }

      return results[0] ?? null;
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
