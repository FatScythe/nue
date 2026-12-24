import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, inArray } from 'drizzle-orm';

import {
  DBTransaction,
  OfficeRepository,
  Offices,
  RedisService,
  UserOfficeRepository,
  UserOffices,
  UserRepository,
  Users,
} from '@libs/database';
import { isDefined } from '@libs/common';

import { throwLibModuleError } from '../utils';

export type TenantOfficeItem = typeof Offices.$inferSelect;

@Injectable()
export class GOfficeService {
  // Default cache TTL: 1 hour
  private readonly defaultTtlSeconds = 60 * 60;

  constructor(
    private readonly officeRepo: OfficeRepository,
    private readonly userRepo: UserRepository,
    private readonly userOfficeRepo: UserOfficeRepository,
  ) {}

  // centralize CoreException construction with fixed layer/module metadata...
  private throwError(data: {
    message: string;
    code?: string;
    httpStatus?: HttpStatus;
    details?: Record<string, unknown>;
  }): never {
    const {
      message,
      code = 'GOS',
      httpStatus = HttpStatus.BAD_REQUEST,
      details,
    } = data;
    return throwLibModuleError({
      code,
      message,
      module: 'OFFICE',
      httpStatus,
      details,
    });
  }

  private getTenantOfficesHashKey(tenantId: number): string {
    return `tenant:${tenantId}:offices:hash`;
  }

  private serializeOffice(office: TenantOfficeItem): string {
    return JSON.stringify(office);
  }

  private deserializeOffice(raw: string): TenantOfficeItem {
    const parsed = JSON.parse(raw) as TenantOfficeItem;
    return {
      ...parsed,
      createdAt: new Date(parsed.createdAt),
      updatedAt: new Date(parsed.updatedAt),
      deletedAt: parsed.deletedAt ? new Date(parsed.deletedAt) : null,
    };
  }

  /**
   * Fetches active offices for a tenant as a Map<officeId, TenantOfficeItem> from a Redis Hash.
   * Falls back to DB on cache miss and populates the hash with TTL.
   */
  async getTenantOffices(
    {
      tenantId,
      redisService = null,
      ttlSeconds = this.defaultTtlSeconds,
    }: {
      tenantId: number;
      redisService: RedisService | null;
      ttlSeconds?: number;
    },
    tx?: DBTransaction,
  ) {
    const hashKey = this.getTenantOfficesHashKey(tenantId);
    const officesMap = new Map<number, TenantOfficeItem>();

    if (redisService) {
      const hashEntries = await redisService.hgetall(hashKey);
      const fieldIds = Object.keys(hashEntries);

      if (fieldIds.length > 0) {
        for (const [idStr, raw] of Object.entries(hashEntries)) {
          const office = this.deserializeOffice(raw);
          officesMap.set(office.id ?? Number(idStr), office);
        }
        return officesMap;
      }
    }

    const rows = await this.officeRepo.findAll(
      { where: eq(Offices.tenantId, tenantId) },
      tx,
    );

    for (const row of rows) {
      officesMap.set(row.id, row);
    }

    if (redisService && officesMap.size > 0) {
      for (const [id, office] of officesMap.entries()) {
        await redisService.hset(
          hashKey,
          String(id),
          this.serializeOffice(office),
        );
      }
      await redisService.expire(hashKey, ttlSeconds);
    }

    return officesMap;
  }

  /**
   * Fetches a single active tenant office from the Redis Hash first.
   * Falls back to DB and caches the office in the hash if found.
   */
  async getTenantOfficeById(
    {
      tenantId,
      officeId,
      redisService = null,
      ttlSeconds = this.defaultTtlSeconds,
    }: {
      tenantId: number;
      officeId: number;
      redisService: RedisService | null;
      ttlSeconds?: number;
    },
    tx?: DBTransaction,
  ): Promise<TenantOfficeItem | null> {
    const hashKey = this.getTenantOfficesHashKey(tenantId);
    const fieldKey = String(officeId);

    if (redisService) {
      const cachedRaw = await redisService.hget(hashKey, fieldKey);
      if (cachedRaw) {
        return this.deserializeOffice(cachedRaw);
      }
    }

    const foundOffice = await this.officeRepo.findOne(
      { where: and(eq(Offices.id, officeId), eq(Offices.tenantId, tenantId)) },
      tx,
    );

    if (!foundOffice) {
      return null;
    }

    if (redisService) {
      await redisService.hset(
        hashKey,
        String(foundOffice.id),
        this.serializeOffice(foundOffice),
      );
      await redisService.expire(hashKey, ttlSeconds);
    }

    return foundOffice;
  }

  /**
   * Fetches the active head office for a tenant, checking cache first.
   */
  /**
   * Fetches the active top-level head office for a tenant, checking cache first.
   */
  async getTenantHeadOffice(
    {
      tenantId,
      redisService = null,
      ttlSeconds = this.defaultTtlSeconds,
    }: {
      tenantId: number;
      redisService: RedisService | null;
      ttlSeconds?: number;
    },
    tx?: DBTransaction,
  ): Promise<TenantOfficeItem | null> {
    const officesMap = await this.getTenantOffices(
      {
        tenantId,

        redisService,
        ttlSeconds,
      },
      tx,
    );

    for (const office of officesMap.values()) {
      if (office.isHeadOffice && office.parentId == null) {
        return office;
      }
    }

    return null;
  }

  toOfficeSummary(
    officeId: number | null | undefined,
    officesMap: Map<number, TenantOfficeItem>,
  ) {
    if (officeId == null) return null;

    const office = officesMap.get(officeId);

    if (!office) {
      return {
        id: officeId,
        name: 'UNKNOWN',
        code: 'UNKNOWN',
        isHeadOffice: false,
      };
    }

    return {
      id: office.id,
      name: office.name,
      code: office.code,
      isHeadOffice: Boolean(office.isHeadOffice),
    };
  }

  /**
   * Upserts a single office into the tenant Redis Hash and refreshes TTL.
   */
  async upsertTenantOfficeInCache({
    tenantId,
    office,
    redisService = null,
    ttlSeconds = this.defaultTtlSeconds,
  }: {
    tenantId: number;
    office: TenantOfficeItem;
    redisService: RedisService | null;
    ttlSeconds?: number;
  }): Promise<void> {
    if (!redisService) return;
    const hashKey = this.getTenantOfficesHashKey(tenantId);
    await redisService.hset(
      hashKey,
      String(office.id),
      this.serializeOffice(office),
    );
    await redisService.expire(hashKey, ttlSeconds);
  }

  /**
   * Removes an office field from the tenant Redis Hash on soft delete.
   */
  async removeTenantOfficeFromCache(
    tenantId: number,
    officeId: number,
    redisService: RedisService | null,
  ): Promise<void> {
    if (!redisService) return;
    const hashKey = this.getTenantOfficesHashKey(tenantId);
    await redisService.hdel(hashKey, String(officeId));
  }

  /**
   * Clears and refreshes the cached tenant office hash from the database.
   */
  async updateTenantOfficeCache(
    {
      tenantId,
      redisService = null,
      ttlSeconds = this.defaultTtlSeconds,
    }: {
      tenantId: number;
      redisService: RedisService | null;
      ttlSeconds?: number;
    },
    tx?: DBTransaction,
  ) {
    const hashKey = this.getTenantOfficesHashKey(tenantId);

    if (redisService) {
      await redisService.delete(hashKey);
    }

    return this.getTenantOffices({ tenantId, redisService, ttlSeconds }, tx);
  }

  resolveOfficeName(
    officeId: number | null,
    officesMap: Map<number, { name: string }>,
  ): string {
    if (officeId == null) {
      return 'All Branches';
    }
    return officesMap.get(officeId)?.name ?? `Office ${officeId}`;
  }

  async assertUserCanManageOffices(
    data: {
      tenantId: number;
      userId: string;
      targetOfficeIds: number[];
    },
    tx?: DBTransaction,
  ): Promise<void> {
    const { tenantId, targetOfficeIds, userId } = data;

    if (targetOfficeIds.length === 0) {
      return;
    }

    const dbAdmin = await this.userRepo.findOne(
      {
        selectFn: (table) => ({
          id: table.id,
          tenantId: table.tenantId,
          officeId: table.tenantId,
        }),
        where: eq(Users.id, userId),
      },
      tx,
    );

    if (!dbAdmin || dbAdmin.tenantId !== tenantId) {
      this.throwError({
        message: 'user not found in organization',
        code: 'AAMO01',
        httpStatus: HttpStatus.UNAUTHORIZED,
      });
    }

    // tenant-wide admin (Users.officeId is null) can manage any office in the tenant...
    if (dbAdmin.officeId == null) {
      return;
    }

    // branch-scoped admin must have active UserOffices access to every target officeId...
    const assignedRows = await this.userOfficeRepo.findAll(
      {
        selectFn: (table) => ({ officeId: table.officeId }),
        where: and(
          eq(UserOffices.tenantId, tenantId),
          eq(UserOffices.userId, userId),
          inArray(UserOffices.officeId, targetOfficeIds),
        ),
      },
      tx,
    );

    const permittedOfficeIds = new Set(assignedRows.map((r) => r.officeId));
    const unauthorizedOfficeIds = targetOfficeIds.filter(
      (id) => !permittedOfficeIds.has(id),
    );

    if (unauthorizedOfficeIds.length > 0) {
      this.throwError({
        message:
          'you do not have permission to manage assignments for one or more offices',
        code: 'AAMO02',
        details: { unauthorizedOfficeIds },
        httpStatus: HttpStatus.FORBIDDEN,
      });
    }
  }

  private async resolveHeadOfficeId(
    tenantId: number,
    tx?: DBTransaction,
  ): Promise<number> {
    const headOffice = await this.officeRepo.findOne(
      {
        selectFn: (table) => ({ id: table.id }),
        where: and(
          eq(Offices.tenantId, tenantId),
          eq(Offices.isHeadOffice, true),
        ),
      },
      tx,
    );

    if (!headOffice) {
      this.throwError({
        message: 'head office not configured for tenant',
        code: 'HEAD_OFFICE_NOT_FOUND',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { tenantId },
      });
    }

    return headOffice.id;
  }

  async resolveOfficeId(
    payload: {
      requestedOfficeId: number | null;
      userOfficeId: number | null;
      userId: string;
      tenantId: number;
    },
    defaultToHeadOffice = false,
    tx?: DBTransaction,
  ): Promise<number | null> {
    const {
      requestedOfficeId = null,
      userOfficeId = null,
      userId,
      tenantId,
    } = payload;

    const resolveFallback = async (): Promise<number | null> => {
      if (isDefined<number>(userOfficeId)) {
        return userOfficeId;
      }

      if (defaultToHeadOffice) {
        return this.resolveHeadOfficeId(tenantId, tx);
      }

      return null;
    };

    if (!isDefined<number>(requestedOfficeId)) {
      return resolveFallback();
    }

    // user is already scoped to this office, no need to re-check office ownership or manage permissions...
    if (isDefined<number>(userOfficeId) && requestedOfficeId === userOfficeId) {
      return requestedOfficeId;
    }

    const office = await this.officeRepo.findOne(
      {
        selectFn: (table) => ({ id: table.id }),
        where: and(
          eq(Offices.id, requestedOfficeId),
          eq(Offices.tenantId, tenantId),
        ),
      },
      tx,
    );

    if (!office) {
      this.throwError({
        message: 'invalid office identifier',
        code: 'INVALID_OFFICE_ID',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { officeId: requestedOfficeId },
      });
    }

    await this.assertUserCanManageOffices(
      {
        tenantId,
        userId,
        targetOfficeIds: [requestedOfficeId],
      },
      tx,
    );

    return office.id;
  }
}
