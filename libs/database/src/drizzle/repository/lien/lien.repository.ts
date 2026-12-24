import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { LienStatus } from '@libs/database/drizzle/enums';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import { Liens } from '@libs/database/drizzle/schemas';
import { CoreException } from '@libs/common';

import { throwLienPgError } from '../../pg.error';
import { DbErrorPayload } from '../../types';

@Injectable()
export class LienRepository extends BaseRepository<typeof Liens> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, Liens);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'LIR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'LIEN',
    });
  }

  async transformAndValidate(
    data: typeof Liens.$inferInsert,
  ): Promise<typeof Liens.$inferInsert> {
    const { tenantId, accountId, createdBy } = data;

    if (!tenantId)
      throw this.buildError({
        message: 'tenant id is required to create a lien',
      });

    if (!accountId)
      throw this.buildError({ message: 'account id is required' });

    if (!createdBy)
      throw this.buildError({ message: 'creator user id is required' });

    const now = new Date();

    return {
      ...data,
      id: uuidv7(),
      status: data.status || LienStatus.Active,
      createdAt: now,
      updatedAt: now,
    };
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwLienPgError(error, payload, { layer: 'REPOSITORY' });
  }
}
