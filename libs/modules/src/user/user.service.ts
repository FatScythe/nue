import { Injectable } from '@nestjs/common';

import { and, eq } from 'drizzle-orm';

import {
  DBTransaction,
  RedisService,
  UserRepository,
  Users,
} from '@libs/database';

// Safe user projection for tenant lookups/caches (excludes hashedPassword & secretKey)...
export type TenantUserItem = Omit<
  typeof Users.$inferSelect,
  'hashedPassword' | 'secretKey' | 'deletedAt'
>;

@Injectable()
export class GUserService {
  // Default cache TTL: 1 hour...
  private readonly defaultTtlSeconds = 60 * 60;
  private readonly defaultInitialLimit = 100;

  constructor(private readonly userRepo: UserRepository) {}

  private getTenantUsersHashKey(tenantId: number): string {
    return `tenant:${tenantId}:users:hash`;
  }

  private serializeUser(user: TenantUserItem): string {
    return JSON.stringify(user);
  }

  private deserializeUser(raw: string): TenantUserItem {
    const parsed = JSON.parse(raw) as TenantUserItem;
    return {
      ...parsed,
      createdAt: new Date(parsed.createdAt),
      updatedAt: new Date(parsed.updatedAt),
    };
  }

  private getUserSelectFields(table = Users) {
    return {
      id: table.id,
      tenantId: table.tenantId,
      type: table.type,
      status: table.status,
      emailAddress: table.emailAddress,
      firstName: table.firstName,
      lastName: table.lastName,
      otherNames: table.otherNames,
      ipWhitelist: table.ipWhitelist,
      isOtpEnabled: table.isOtpEnabled,
      roleId: table.roleId,
      scopes: table.scopes,
      officeId: table.officeId,
      createdBy: table.createdBy,
      approvedBy: table.approvedBy,
      createdAt: table.createdAt,
      updatedAt: table.updatedAt,
    };
  }

  toActorSummary(
    userId: string | null | undefined,
    usersMap: Map<string, TenantUserItem>,
  ) {
    if (!userId) return null;

    const u = usersMap.get(userId);

    if (!u)
      return {
        id: userId,
        firstName: 'UNKNOWN',
        lastName: 'UNKNOWN',
        emailAddress: 'unknown@mail.com',
      };

    return {
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      emailAddress: u.emailAddress,
    };
  }

  /**
   * Fetches active users for a tenant as a Map<userId, TenantUserItem> from a Redis Hash.
   * Falls back to DB (bounded by `limit`) and populates the hash with TTL on miss.
   */
  async getTenantUsers(
    tenantId: number,
    redisService: RedisService | null,
    options?: {
      limit?: number;
      ttlSeconds?: number;
    },
    tx?: DBTransaction,
  ) {
    const hashKey = this.getTenantUsersHashKey(tenantId);
    const limit = options?.limit ?? this.defaultInitialLimit;
    const ttlSeconds = options?.ttlSeconds ?? this.defaultTtlSeconds;
    const usersMap = new Map<string, TenantUserItem>();

    if (redisService) {
      const hashEntries = await redisService.hgetall(hashKey);
      const fieldIds = Object.keys(hashEntries);

      if (fieldIds.length > 0) {
        for (const [id, raw] of Object.entries(hashEntries)) {
          usersMap.set(id, this.deserializeUser(raw));
        }

        return usersMap;
      }
    }

    const rows = await this.userRepo.findAll(
      {
        selectFn: (table) => this.getUserSelectFields(table),
        where: eq(Users.tenantId, tenantId),
        limit,
      },
      tx,
    );

    for (const row of rows) {
      usersMap.set(row.id, row);
    }

    if (redisService && usersMap.size > 0) {
      for (const [id, user] of usersMap.entries()) {
        await redisService.hset(hashKey, id, this.serializeUser(user));
      }
      await redisService.expire(hashKey, ttlSeconds);
    }

    return usersMap;
  }

  /**
   * Fetches a single active tenant user from the Redis Hash first.
   * If missing in the hash, checks DB and caches the user in the hash if found.
   */
  async getTenantUserById(
    {
      tenantId,
      userId,
      redisService = null,
      ttlSeconds = this.defaultTtlSeconds,
    }: {
      tenantId: number;
      userId: string;
      redisService: RedisService | null;
      ttlSeconds?: number;
    },
    tx?: DBTransaction,
  ): Promise<TenantUserItem | null> {
    const hashKey = this.getTenantUsersHashKey(tenantId);

    if (redisService) {
      const cachedRaw = await redisService.hget(hashKey, userId);
      if (cachedRaw) {
        return this.deserializeUser(cachedRaw);
      }
    }

    const foundUser = await this.userRepo.findOne(
      {
        selectFn: (table) => this.getUserSelectFields(table),
        where: and(eq(Users.id, userId), eq(Users.tenantId, tenantId)),
      },
      tx,
    );

    if (!foundUser) {
      return null;
    }

    if (redisService) {
      await redisService.hset(
        hashKey,
        foundUser.id,
        this.serializeUser(foundUser),
      );
      await redisService.expire(hashKey, ttlSeconds);
    }

    return foundUser;
  }

  /**
   * Upserts a single user into the tenant Redis Hash and refreshes the TTL.
   */
  async upsertTenantUserInCache(
    tenantId: number,
    user: TenantUserItem,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ): Promise<void> {
    if (!redisService) return;
    const hashKey = this.getTenantUsersHashKey(tenantId);
    await redisService.hset(hashKey, user.id, this.serializeUser(user));
    await redisService.expire(hashKey, ttlSeconds);
  }

  /**
   * Removes a user field from the tenant Redis Hash (e.g., on soft delete).
   */
  async removeTenantUserFromCache(
    tenantId: number,
    userId: string,
    redisService: RedisService | null,
  ): Promise<void> {
    if (!redisService) return;
    const hashKey = this.getTenantUsersHashKey(tenantId);
    await redisService.hdel(hashKey, userId);
  }

  /**
   * Refreshes the cached tenant user hash from the database with a TTL.
   */
  async updateTenantUserCache(
    tenantId: number,
    redisService: RedisService | null,
    options?: {
      limit?: number;
      ttlSeconds?: number;
    },
    tx?: DBTransaction,
  ) {
    const hashKey = this.getTenantUsersHashKey(tenantId);

    if (redisService) {
      await redisService.delete(hashKey);
    }

    return this.getTenantUsers(tenantId, redisService, options, tx);
  }
}
