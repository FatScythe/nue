import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import { Roles } from '@libs/database/drizzle/schemas';
import { DbErrorPayload, DBTransaction } from '@libs/database/drizzle/types';
import { CoreException } from '@libs/common';

import { throwRolePgError } from '../../pg.error';

@Injectable()
export class RoleRepository extends BaseRepository<typeof Roles> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, Roles);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'RLR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'ROLE',
    });
  }

  async transformAndValidate(
    data: typeof Roles.$inferInsert,
  ): Promise<typeof Roles.$inferInsert> {
    const { id = '', name, tenantId } = data;

    if (!tenantId)
      throw this.buildError({
        message: 'tenant id is required to create a new role',
      });

    if (!name)
      throw this.buildError({
        message: 'role name is required to create a new role',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });

    const now = new Date();

    return {
      ...data,
      id: id || uuidv7(),
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * create a new role
   */
  async create(
    data: Omit<typeof Roles.$inferInsert, 'id'>,
    tx?: DBTransaction,
  ) {
    try {
      const transformedData = await this.transformAndValidate({
        ...data,
        id: '',
      });
      const result = await this.getClient(tx)
        .insert(Roles)
        .values(transformedData)
        .returning();
      return result[0];
    } catch (error) {
      this.throwDbError(error, data);
    }
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwRolePgError(error, payload, { layer: 'REPOSITORY' });
  }
}
