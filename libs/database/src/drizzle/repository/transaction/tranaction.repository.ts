import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { TransactionStatus } from '@libs/database/drizzle/enums';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import { Transactions } from '@libs/database/drizzle/schemas';
import { CoreException } from '@libs/common';

import { throwTransactionPgError } from '../../pg.error';
import { DbErrorPayload } from '../../types';

@Injectable()
export class TransactionRepository extends BaseRepository<typeof Transactions> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, Transactions);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'TNR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'TRANSACTION',
    });
  }

  async transformAndValidate(
    data: typeof Transactions.$inferInsert,
  ): Promise<typeof Transactions.$inferInsert> {
    const { id, tenantId, createdBy } = data;

    if (!tenantId)
      throw this.buildError({
        message: 'tenant id is required to perform a transaction',
      });

    if (!createdBy)
      throw this.buildError({ message: 'creator user id is required' });

    const now = new Date();

    return {
      ...data,
      id: id || uuidv7(),
      status: data.status || TransactionStatus.PendingApproval,
      createdAt: now,
      updatedAt: now,
    };
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwTransactionPgError(error, payload, {
      layer: 'REPOSITORY',
    });
  }
}
