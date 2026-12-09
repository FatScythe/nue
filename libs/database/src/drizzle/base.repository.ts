import { HttpStatus, Inject } from '@nestjs/common';

import { sql, SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { PgTable } from 'drizzle-orm/pg-core';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import * as schema from '@libs/database/drizzle/schemas';
import { DatabaseClient, DBTransaction } from '@libs/database/drizzle/types';
import { CoreException } from '@libs/common';

import { extractPgError, PgErrorCode } from './pg.error';

// checks if it is drizzle col. extract the primitive type else return what was passed...
type UnwrapColumn<T> = T extends { _: { data: infer D } } ? D : T;

export type InferSelect<T> = T extends PgTable
  ? // if T is an entire table schema object (e.g. `selectFn: () => Users` | `selectFn: undefined`), return its full inferred row type...
    T['_']['inferSelect']
  : T extends Record<string, any>
    ? // if T is is a custom object ...
      {
        // we loop 2ru each key and check if it is drizzle column...
        [K in keyof T]: T[K] extends { _: { data: any } }
          ? UnwrapColumn<T[K]> // it is drizzle col. extract the primitive type...
          : T[K] extends PgTable // is it a entire table??...
            ? T[K]['_']['inferSelect'] // we can just $inferSelect...
            : T[K] extends Record<string, any>
              ? InferSelect<T[K]> // rerun the loop...
              : T[K]; // leave plain types...
      }
    : T;

export type DbClient = DBTransaction | NodePgDatabase<typeof schema>;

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
      this.throwDbError(error);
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
      this.throwDbError(error);
    }
  }

  async findOne<S extends Record<string, any> = never>(
    options: { where?: SQL } & (
      | { selectFn: (table: TTable) => S; joinFn: (query: any) => any }
      | { selectFn?: (table: TTable) => S }
    ),
    tx?: DBTransaction,
  ): Promise<
    ([S] extends [never] ? TTable['_']['inferSelect'] : InferSelect<S>) | null
  > {
    const client = this.getClient(tx);
    const { where, selectFn } = options;

    let query = selectFn
      ? client.select(selectFn(this.table) as any).from(this.table as any)
      : client.select().from(this.table as any);

    if ('joinFn' in options) {
      query = options.joinFn(query);
    }

    const results = await query.where(where).limit(1);

    if (!results || (Array.isArray(results) && results.length === 0)) {
      return null;
    }

    return results[0] as any;
  }

  async findAll<S extends Record<string, any> = never>(
    options: {
      where?: SQL;
      limit?: number;
      offset?: number;
      orderBy?: SQL | SQL[] | ((table: TTable) => SQL | SQL[]);
      joinFn?: (query: any) => any;
    } & ({ selectFn: (table: TTable) => S } | { selectFn?: undefined }),
    tx?: DBTransaction,
  ): Promise<
    ([S] extends [never] ? TTable['_']['inferSelect'] : InferSelect<S>)[]
  > {
    const client = this.getClient(tx);
    const { where, selectFn, limit, offset, orderBy, joinFn } = options;

    let query: any = selectFn
      ? client.select(selectFn(this.table) as any).from(this.table as any)
      : client.select().from(this.table as any);

    if (joinFn) query = joinFn(query);

    if (where) query = query.where(where);

    if (orderBy) {
      const orderExprs =
        typeof orderBy === 'function' ? orderBy(this.table) : orderBy;
      query = query.orderBy(
        ...(Array.isArray(orderExprs) ? orderExprs : [orderExprs]),
      );
    }

    if (typeof limit === 'number') query = query.limit(limit);

    if (typeof offset === 'number') query = query.offset(offset);

    const results = await query;
    return results as any;
  }

  async findAndCount<S extends Record<string, any> = never>(
    options: {
      where?: SQL;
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
    const client = this.getClient(tx);
    const { where, selectFn, limit, offset, orderBy, joinFn } = options;

    let query: any = selectFn
      ? client.select(selectFn(this.table) as any).from(this.table as any)
      : client.select().from(this.table as any);

    if (joinFn) query = joinFn(query);

    if (where) query = query.where(where);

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
    if (where) countQuery = countQuery.where(where);

    const [results, countResult] = await Promise.all([query, countQuery]);

    const total = Number(countResult[0]?.count ?? 0);

    return [results as any, total];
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
          ...data,
          updatedAt: new Date(), // TODO: Triggers
        })
        .where(where)
        .returning();

      if (!results || results.length === 0) {
        return null;
      }

      return results[0] as T;
    } catch (error) {
      this.throwDbError(error);
    }
  }

  async delete(where: SQL, tx?: DBTransaction) {
    const client = this.getClient(tx);
    const [result] = await client.delete(this.table).where(where).returning();
    return result;
  }

  async count(where?: SQL, tx?: DBTransaction): Promise<number> {
    const client = this.getClient(tx);

    const result = await client
      .select({ count: sql`count(*)` })
      .from(this.table as any)
      .where(where);

    return Number(result[0]?.count ?? 0);
  }

  async exists(where: SQL | undefined, tx?: DBTransaction): Promise<boolean> {
    const client = this.getClient(tx);

    const result = await client
      .select({ dummy: sql`1` })
      .from(this.table as any)
      .where(where)
      .limit(1);

    return result.length > 0;
  }

  protected handleBaseDbError(
    error: unknown,
    payload: Record<string, any> = {},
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
        details: { pgConstraint, pgDetail, dbPayload: { ...payload } },
      });
    }

    if (pgCode === PgErrorCode.ForeignKeyViolation) {
      throw this.buildError({
        code: 'INVALID_REFERENCE',
        message: 'referenced foreign record does not exist',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { pgConstraint, pgDetail, dbPayload: { ...payload } },
      });
    }

    if (pgCode === PgErrorCode.NotNullViolation) {
      throw this.buildError({
        code: 'MISSING_REQUIRED_FIELD',
        message: 'missing required record field',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { pgColumn, pgDetail, dbPayload: { ...payload } },
      });
    }

    if (pgCode === PgErrorCode.CheckViolation) {
      throw this.buildError({
        code: 'CHECK_VIOLATION',
        message: 'record violates check constraint',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { pgConstraint, pgDetail, dbPayload: { ...payload } },
      });
    }

    if (pgCode === PgErrorCode.DeadlockDetected) {
      throw this.buildError({
        code: 'DEADLOCK_DETECTED',
        message: 'transaction deadlock detected, please retry',
        httpStatus: HttpStatus.CONFLICT,
        details: { pgConstraint, pgDetail, dbPayload: { ...payload } },
      });
    }

    if (pgCode === PgErrorCode.SerializationFailure) {
      throw this.buildError({
        code: 'SERIALIZATION_FAILURE',
        message: 'transaction serialization failure, please retry',
        httpStatus: HttpStatus.CONFLICT,
        details: { pgConstraint, pgDetail, dbPayload: { ...payload } },
      });
    }

    throw this.buildError({
      code: 'PERSISTENCE_ERROR',
      message: 'failed to persist record',
      httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      details: { pgCode, pgConstraint, pgDetail, dbPayload: { ...payload } },
    });
  }

  protected throwDbError(error: unknown, payload?: Record<string, any>): never {
    this.handleBaseDbError(error, payload);
  }

  protected getClient(tx?: DBTransaction): DatabaseClient {
    // If 'tx' exists, we use it (ensuring ACID compliance)
    // otherwise, we use the main pool...
    return tx || this.db;
  }
}
