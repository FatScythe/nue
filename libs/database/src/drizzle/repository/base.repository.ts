import { HttpStatus, Inject } from '@nestjs/common';

import { and, isNull, sql, SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { PgTable } from 'drizzle-orm/pg-core';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import * as schema from '@libs/database/drizzle/schemas';
import {
  DBClient,
  DbErrorPayload,
  DBTransaction,
  InferSelect,
  RowLockConfig,
  RowLockMode,
} from '@libs/database/drizzle/types';
import { CoreException } from '@libs/common';

import { extractPgError, PgErrorCode } from '../pg.error';

export abstract class BaseRepository<TTable extends PgTable> {
  dbClient: NodePgDatabase<typeof schema>;

  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
    protected readonly table: TTable,
  ) {
    this.dbClient = this.db;
  }

  protected abstract buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException;

  protected abstract transformAndValidate(
    data: TTable['_']['inferInsert'],
  ): Promise<TTable['_']['inferInsert']>;

  async create(
    data: Omit<TTable['_']['inferInsert'], 'id'> & { id?: string },
    tx?: DBTransaction,
  ): Promise<TTable['_']['inferSelect'] | null> {
    try {
      const client = this.getClient(tx);
      const transformData = await this.transformAndValidate(data);

      const result = await client
        .insert(this.table)
        .values(transformData)
        .returning();

      return result[0] || null;
    } catch (error) {
      this.throwDbError(error, data);
    }
  }

  async createMany(
    data: Array<Omit<TTable['_']['inferInsert'], 'id'> & { id?: string }>,
    tx?: DBTransaction,
  ): Promise<Array<TTable['_']['inferSelect']>> {
    try {
      if (data.length === 0) {
        return [];
      }

      const client = this.getClient(tx);
      const transformedRows = await Promise.all(
        data.map((item) => this.transformAndValidate(item)),
      );

      const result = await client
        .insert(this.table)
        .values(transformedRows as Array<TTable['_']['inferInsert']>)
        .returning();

      return result;
    } catch (error) {
      this.throwDbError(error, data);
    }
  }

  async findOne<S extends Record<string, any> = never>(
    options: {
      where?: SQL;
      includeDeleted?: boolean;
      lock?: RowLockMode;
      lockConfig?: RowLockConfig;
    } & (
      | { selectFn: (table: TTable) => S; joinFn: (query: any) => any }
      | { selectFn?: (table: TTable) => S }
    ),
    tx?: DBTransaction,
  ): Promise<
    ([S] extends [never] ? TTable['_']['inferSelect'] : InferSelect<S>) | null
  > {
    try {
      const client = this.getClient(tx);
      const {
        where,
        selectFn,
        includeDeleted = false,
        lock,
        lockConfig,
      } = options;
      const combinedWhere = this.buildWhereClause(where, includeDeleted);

      let query: any = selectFn
        ? client.select(selectFn(this.table) as any).from(this.table as any)
        : client.select().from(this.table as any);

      if ('joinFn' in options && options.joinFn) {
        query = options.joinFn(query);
      }

      if (combinedWhere) {
        query = query.where(combinedWhere);
      }

      query = query.limit(1);

      if (lock && typeof query.for === 'function') {
        query = lockConfig ? query.for(lock, lockConfig) : query.for(lock);
      }

      const results = await query;

      if (!results || (Array.isArray(results) && results.length === 0)) {
        return null;
      }

      return results[0] as any;
    } catch (error) {
      this.throwDbError(error);
    }
  }

  async findAll<S extends Record<string, any> = never>(
    options: {
      where?: SQL;
      includeDeleted?: boolean;
      limit?: number;
      offset?: number;
      orderBy?: SQL | SQL[] | ((table: TTable) => SQL | SQL[]);
      joinFn?: (query: any) => any;
      lock?: RowLockMode;
      lockConfig?: RowLockConfig;
    } & ({ selectFn: (table: TTable) => S } | { selectFn?: undefined }),
    tx?: DBTransaction,
  ): Promise<
    ([S] extends [never] ? TTable['_']['inferSelect'] : InferSelect<S>)[]
  > {
    try {
      const client = this.getClient(tx);
      const {
        where,
        includeDeleted = false,
        selectFn,
        limit,
        offset,
        orderBy,
        joinFn,
        lock,
        lockConfig,
      } = options;
      const combinedWhere = this.buildWhereClause(where, includeDeleted);

      let query: any = selectFn
        ? client.select(selectFn(this.table) as any).from(this.table as any)
        : client.select().from(this.table as any);

      if (joinFn) query = joinFn(query);

      if (combinedWhere) query = query.where(combinedWhere);

      if (orderBy) {
        const orderExprs =
          typeof orderBy === 'function' ? orderBy(this.table) : orderBy;
        query = query.orderBy(
          ...(Array.isArray(orderExprs) ? orderExprs : [orderExprs]),
        );
      }

      if (typeof limit === 'number') query = query.limit(limit);

      if (typeof offset === 'number') query = query.offset(offset);

      if (lock && typeof query.for === 'function') {
        query = lockConfig ? query.for(lock, lockConfig) : query.for(lock);
      }

      const results = await query;
      return results as any;
    } catch (error) {
      this.throwDbError(error);
    }
  }

  async findAndCount<S extends Record<string, any> = never>(
    options: {
      where?: SQL;
      includeDeleted?: boolean;
      limit?: number;
      offset?: number;
      orderBy?: SQL | SQL[] | ((table: TTable) => SQL | SQL[]);
      joinFn?: (query: any) => any;
    } & ({ selectFn: (table: TTable) => S } | { selectFn?: undefined }),
    tx?: DBTransaction,
  ): Promise<
    [
      ([S] extends [never] ? TTable['_']['inferSelect'] : InferSelect<S>)[],
      number,
    ]
  > {
    try {
      const client = this.getClient(tx);
      const {
        where,
        includeDeleted = false,
        selectFn,
        limit,
        offset,
        orderBy,
        joinFn,
      } = options;
      const combinedWhere = this.buildWhereClause(where, includeDeleted);

      let query: any = selectFn
        ? client.select(selectFn(this.table) as any).from(this.table as any)
        : client.select().from(this.table as any);

      if (joinFn) query = joinFn(query);

      if (combinedWhere) query = query.where(combinedWhere);

      if (orderBy) {
        const orderExprs =
          typeof orderBy === 'function' ? orderBy(this.table) : orderBy;
        query = query.orderBy(
          ...(Array.isArray(orderExprs) ? orderExprs : [orderExprs]),
        );
      }

      if (typeof limit === 'number') query = query.limit(limit);
      if (typeof offset === 'number') query = query.offset(offset);

      let countQuery: any = client
        .select({ count: sql<number>`count(*)` })
        .from(this.table as any);

      if (joinFn) countQuery = joinFn(countQuery);
      if (combinedWhere) countQuery = countQuery.where(combinedWhere);

      const [results, countResult] = await Promise.all([query, countQuery]);

      const total = Number(countResult[0]?.count ?? 0);

      return [results as any, total];
    } catch (error) {
      this.throwDbError(error);
    }
  }

  async update<T extends Record<string, any> = TTable['_']['inferSelect']>(
    where: SQL,
    data: Partial<TTable['_']['inferInsert']>,
    tx?: DBTransaction,
  ): Promise<T | null> {
    try {
      const client = this.getClient(tx);

      const results = await client
        .update(this.table as any)
        .set({
          updatedAt: new Date(), // TODO: Triggers
          ...data,
        })
        .where(where)
        .returning();

      if (!results || results.length === 0) {
        return null;
      }

      return results[0] as T;
    } catch (error) {
      this.throwDbError(error, data);
    }
  }

  async delete(where: SQL, tx?: DBTransaction) {
    try {
      const client = this.getClient(tx);
      const [result] = await client.delete(this.table).where(where).returning();
      return result;
    } catch (error) {
      this.throwDbError(error, {});
    }
  }

  async count(where?: SQL, tx?: DBTransaction): Promise<number> {
    try {
      const client = this.getClient(tx);

      const result = await client
        .select({ count: sql`count(*)` })
        .from(this.table as any)
        .where(where);

      return Number(result[0]?.count ?? 0);
    } catch (error) {
      this.throwDbError(error);
    }
  }

  async exists(where: SQL | undefined, tx?: DBTransaction): Promise<boolean> {
    try {
      const client = this.getClient(tx);

      const result = await client
        .select({ dummy: sql`1` })
        .from(this.table as any)
        .where(where)
        .limit(1);

      return result.length > 0;
    } catch (error) {
      this.throwDbError(error);
    }
  }

  protected handleBaseDbError(
    error: unknown,
    payload: DbErrorPayload = {},
  ): never {
    if (error instanceof CoreException) {
      throw error;
    }

    const { pgCode, pgConstraint, pgDetail, pgColumn } = extractPgError(error);

    if (pgCode === PgErrorCode.UniqueViolation) {
      throw this.buildError({
        code: 'DUPLICATE_RECORD',
        message: 'duplicate record violates unique constraint',
        httpStatus: HttpStatus.CONFLICT,
        details: { pgConstraint, pgDetail, dbPayload: payload },
      });
    }

    if (pgCode === PgErrorCode.ForeignKeyViolation) {
      throw this.buildError({
        code: 'INVALID_REFERENCE',
        message: 'referenced foreign record does not exist',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { pgConstraint, pgDetail, dbPayload: payload },
      });
    }

    if (pgCode === PgErrorCode.NotNullViolation) {
      throw this.buildError({
        code: 'MISSING_REQUIRED_FIELD',
        message: 'missing required record field',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { pgColumn, pgDetail, dbPayload: payload },
      });
    }

    if (pgCode === PgErrorCode.CheckViolation) {
      throw this.buildError({
        code: 'CHECK_VIOLATION',
        message: 'record violates check constraint',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { pgConstraint, pgDetail, dbPayload: payload },
      });
    }

    if (pgCode === PgErrorCode.DeadlockDetected) {
      throw this.buildError({
        code: 'DEADLOCK_DETECTED',
        message: 'transaction deadlock detected, please retry',
        httpStatus: HttpStatus.CONFLICT,
        details: { pgConstraint, pgDetail, dbPayload: payload },
      });
    }

    if (pgCode === PgErrorCode.SerializationFailure) {
      throw this.buildError({
        code: 'SERIALIZATION_FAILURE',
        message: 'transaction serialization failure, please retry',
        httpStatus: HttpStatus.CONFLICT,
        details: { pgConstraint, pgDetail, dbPayload: payload },
      });
    }

    throw this.buildError({
      code: 'PERSISTENCE_ERROR',
      message: 'failed to persist record',
      httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      details: { pgCode, pgConstraint, pgDetail, dbPayload: payload },
    });
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    this.handleBaseDbError(error, payload);
  }

  protected getClient(tx?: DBTransaction): DBClient {
    // If 'tx' exists, we use it (ensuring ACID compliance)
    // otherwise, we use the main pool...
    return tx || this.db;
  }

  protected getSoftDeleteFilter(includeDeleted = false): SQL | undefined {
    if (includeDeleted) {
      return undefined;
    }

    const tableRecord = this.table as unknown as Record<string, unknown>;
    const deletedAtColumn = tableRecord.deletedAt;

    if (!deletedAtColumn) {
      return undefined;
    }

    return isNull(deletedAtColumn as any);
  }

  protected buildWhereClause(
    where: SQL | undefined,
    includeDeleted = false,
  ): SQL | undefined {
    const filters = [where, this.getSoftDeleteFilter(includeDeleted)].filter(
      (expr): expr is SQL => Boolean(expr),
    );

    if (filters.length === 0) {
      return undefined;
    }

    return filters.length === 1 ? filters[0] : and(...filters);
  }
}
