import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import {
  RedisService,
  UserOfficeRepository,
  UserOffices,
} from '@libs/database';
import { PortalReqUser } from '@libs/common';
import { GOfficeService } from '@libs/modules';

import { ClientException } from '../../common/exceptions';

@Injectable()
export class UserOfficeService {
  constructor(
    private readonly gOfficeService: GOfficeService,
    private readonly redisService: RedisService,
    private readonly userOfficeRepo: UserOfficeRepository,
  ) {}

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'UOFS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }

  private get db() {
    return this.userOfficeRepo.dbClient;
  }

  /**
   * Assigns one or more offices to a user within a tenant.
   * Reactivates soft-deleted rows when present and inserts missing ones.
   */
  async assignUserOffices(
    data: {
      userId: string;
      officeIds: number[];
    },
    user: PortalReqUser,
  ) {
    const tenantId = user.tenantId!;
    const uniqueOfficeIds = Array.from(new Set(data.officeIds));

    if (uniqueOfficeIds.length === 0) {
      return [];
    }

    // ensure all requested offices exist, are active, and belong to this tenant...
    const officesMap = await this.gOfficeService.getTenantOffices(
      tenantId,
      this.db,
      this.redisService,
    );

    const invalidOfficeIds = uniqueOfficeIds.filter(
      (id) => !officesMap.has(id),
    );

    if (invalidOfficeIds.length > 0) {
      this.throwClientError({
        message: `One or more offices do not exist in tenant ${tenantId}`,
        code: 'OFFICE_NOT_FOUND',
        details: { officeIds: invalidOfficeIds },
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const result = await this.db.transaction(async (tx) => {
      const now = new Date();

      // find existing rows (active or soft-deleted) for these officeIds...
      const existingRows = await this.userOfficeRepo.findAll(
        {
          where: and(
            eq(UserOffices.tenantId, tenantId),
            eq(UserOffices.userId, data.userId),
            inArray(UserOffices.officeId, uniqueOfficeIds),
          ),
        },
        tx,
      );

      const activeOfficeIds: number[] = [];
      const softDeletedOfficeIds: number[] = [];

      for (const row of existingRows) {
        if (row.deletedAt == null) {
          activeOfficeIds.push(row.officeId);
        } else {
          softDeletedOfficeIds.push(row.officeId);
        }
      }

      const officeIdsToInsert = uniqueOfficeIds.filter(
        (officeId) =>
          !activeOfficeIds.includes(officeId) &&
          !softDeletedOfficeIds.includes(officeId),
      );

      // reactivate soft-deleted rows using composite key columns...
      if (softDeletedOfficeIds.length > 0) {
        await this.userOfficeRepo.update(
          and(
            eq(UserOffices.tenantId, tenantId),
            eq(UserOffices.userId, data.userId),
            inArray(UserOffices.officeId, softDeletedOfficeIds),
            isNotNull(UserOffices.deletedAt),
          )!,
          {
            deletedAt: null,
            updatedAt: now,
          },
          tx,
        );
      }

      // insert new assignments
      if (officeIdsToInsert.length > 0) {
        const createUserOfficeObj = officeIdsToInsert.map((officeId) => ({
          tenantId,
          userId: data.userId,
          officeId,
          deletedAt: null,
          createdBy: user.sub,
          createdAt: now,
          updatedAt: now,
        }));

        await this.userOfficeRepo.createMany(createUserOfficeObj, tx);
      }

      // return current active assignments for the requested offices...
      return this.userOfficeRepo.findAll(
        {
          where: and(
            eq(UserOffices.tenantId, tenantId),
            eq(UserOffices.userId, data.userId),
            inArray(UserOffices.officeId, uniqueOfficeIds),
            isNull(UserOffices.deletedAt),
          ),
        },
        tx,
      );
    });

    return result;
  }

  /**
   * Soft-deletes an active user-office assignment within a tenant.
   */
  async unassignUserOffice(
    data: {
      userId: string;
      officeId: number;
    },
    user: PortalReqUser,
  ): Promise<{ unassigned: boolean }> {
    const tenantId = user.tenantId!;

    const now = new Date();

    const [updated] = await this.db
      .update(UserOffices)
      .set({
        deletedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(UserOffices.tenantId, tenantId),
          eq(UserOffices.userId, data.userId),
          eq(UserOffices.officeId, data.officeId),
          isNull(UserOffices.deletedAt),
        ),
      )
      .returning({ officeId: UserOffices.officeId });

    if (!updated) {
      this.throwClientError({
        message: `Active office assignment not found for user ${data.userId} and office ${data.officeId}`,
        code: 'USER_OFFICE_NOT_FOUND',
        details: { userId: data.userId, officeId: data.officeId },
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    return { unassigned: true };
  }
}
