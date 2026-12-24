import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { CustomerStatus, CustomerType } from '@libs/database/drizzle/enums';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import { Customers } from '@libs/database/drizzle/schemas';
import { CoreException } from '@libs/common';

import { throwCustomerPgError } from '../../pg.error';
import { DbErrorPayload } from '../../types';

@Injectable()
export class CustomerRepository extends BaseRepository<typeof Customers> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, Customers);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'CUR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'CUSTOMER',
    });
  }

  async transformAndValidate(
    data: typeof Customers.$inferInsert,
  ): Promise<typeof Customers.$inferInsert> {
    const {
      type,
      firstName,
      lastName,
      dateOfBirth,
      businessName,
      dateOfIncorporation,
      emailAddress,
    } = data;

    if (!emailAddress)
      throw this.buildError({
        message: 'email address is required',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    if (!data.tenantId)
      throw this.buildError({
        message: 'tenant id is required to open create a customer',
      });
    if (!data.createdBy)
      throw this.buildError({ message: 'creator user id is required' });

    if (type === CustomerType.Individual) {
      if (!firstName || !lastName) {
        throw this.buildError({
          message:
            'first name and last name is required for individual customers',
          code: 'VALIDATION_FAILED',
          httpStatus: HttpStatus.BAD_REQUEST,
        });
      }
      if (!dateOfBirth) {
        throw this.buildError({
          message: 'date of birth is required for individual customers',
          code: 'VALIDATION_FAILED',
          httpStatus: HttpStatus.BAD_REQUEST,
        });
      }
    } else if (type === CustomerType.Corporate) {
      if (!businessName) {
        throw this.buildError({
          message: 'business name is required for corporate customers',
          code: 'VALIDATION_FAILED',
          httpStatus: HttpStatus.BAD_REQUEST,
        });
      }
      if (!dateOfIncorporation) {
        throw this.buildError({
          message: 'date of incorporation is required for corporate customers',
          code: 'VALIDATION_FAILED',
          httpStatus: HttpStatus.BAD_REQUEST,
        });
      }
    }

    const now = new Date();
    return {
      ...data,
      id: data.id ?? uuidv7(),
      ...(firstName && { firstName: firstName.toUpperCase().trim() }),
      ...(lastName && { lastName: lastName.toUpperCase().trim() }),
      ...(data.middleName && {
        middleName: data.middleName.toUpperCase().trim(),
      }),

      ...(businessName && { businessName: businessName.toUpperCase().trim() }),

      status: data.status || CustomerStatus.PendingVerification,
      emailAddress: emailAddress.toLowerCase().trim(),
      createdAt: now,
      updatedAt: now,
    };
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwCustomerPgError(error, payload, { layer: 'REPOSITORY' });
  }
}
