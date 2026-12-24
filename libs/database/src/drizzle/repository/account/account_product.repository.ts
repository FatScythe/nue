import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { v7 as uuidv7 } from 'uuid';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import { AccountProducts } from '@libs/database/drizzle/schemas';
import { DbErrorPayload, DBTransaction } from '@libs/database/drizzle/types';
import { CoreException } from '@libs/common';

import { throwAccountProductPgError } from '../../pg.error';

@Injectable()
export class AccountProductRepository extends BaseRepository<
  typeof AccountProducts
> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, AccountProducts);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'APR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'ACCOUNT_PRODUCT',
    });
  }

  async transformAndValidate(
    data: typeof AccountProducts.$inferInsert,
  ): Promise<typeof AccountProducts.$inferInsert> {
    const { tenantId, name, code, createdBy, approvedBy } = data;

    if (!tenantId) {
      throw this.buildError({
        message: 'tenant ID is required to create an Account Product',
      });
    }

    if (!code) {
      throw this.buildError({
        message: 'product code is required for Account Product',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!name) {
      throw this.buildError({
        message: 'product name is required',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!createdBy || !approvedBy) {
      throw this.buildError({
        message: 'creator and/or approver, required',
      });
    }

    const now = new Date();

    return {
      ...data,
      id: data.id || uuidv7(),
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
  ): Promise<typeof AccountProducts.$inferSelect | null> {
    const client = this.getClient(tx);

    const result = await client
      .select()
      .from(AccountProducts)
      .where(
        and(
          eq(AccountProducts.tenantId, tenantId),
          eq(AccountProducts.code, code.trim()),
        ),
      )
      .limit(1);

    return result[0] || null;
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwAccountProductPgError(error, payload, { layer: 'REPOSITORY' });
  }
}
