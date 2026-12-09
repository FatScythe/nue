import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { BaseRepository } from '@libs/database/drizzle/base.repository';
import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import * as schema from '@libs/database/drizzle/schemas';
import {
  IDX_UO_UNIQUE_USER_OFFICES,
  UserOffices,
} from '@libs/database/drizzle/schemas';
import { CoreException } from '@libs/common';

import { extractPgError, PgErrorCode } from '../../pg.error';

@Injectable()
export class UserOfficeRepository extends BaseRepository<typeof UserOffices> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, UserOffices);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'UOFR',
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
    data: typeof UserOffices.$inferInsert,
  ): Promise<typeof UserOffices.$inferInsert> {
    const { tenantId, officeId, userId, createdBy } = data;

    if (!tenantId) {
      throw this.buildError({
        message: 'tenant ID is required to create a user-office relationship',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!userId) {
      throw this.buildError({
        message: 'user ID is required to create a user-office relationship',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!officeId) {
      throw this.buildError({
        message: 'office ID is required to create a user-office relationship',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!createdBy) {
      throw this.buildError({
        message: 'user-office relationship creator required',
      });
    }

    const now = new Date();
    return {
      ...data,
      createdAt: now,
      updatedAt: now,
    };
  }

  throwDbError(error: unknown, payload?: Record<string, any>): never {
    if (error instanceof CoreException) {
      throw error;
    }

    const { pgCode, pgConstraint } = extractPgError(error);

    if (pgCode === PgErrorCode.UniqueViolation) {
      if (pgConstraint === IDX_UO_UNIQUE_USER_OFFICES) {
        throw this.buildError({
          message: 'A user-office relationship already exists',
          code: 'UNIQUE_USER_OFFICE',
          details: { userId: payload?.userId, officeId: payload?.officeId },
          httpStatus: HttpStatus.CONFLICT,
        });
      }

      throw this.buildError({
        message: 'Duplicate user office record',
        code: 'DUPLICATE_USER_OFFICE',
        httpStatus: HttpStatus.CONFLICT,
        details: { pgConstraint, pgCode },
      });
    }

    throw error;
  }
}
