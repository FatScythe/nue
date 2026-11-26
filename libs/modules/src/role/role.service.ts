import { Injectable } from '@nestjs/common';

import { and, eq, isNull } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import {
  DbClient,
  DEFAULT_PERMISSION,
  RedisService,
  Roles,
  RoleStatus,
} from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';

export type TenantRoleItem = typeof Roles.$inferSelect;

@Injectable()
export class GRoleService {
  // Default cache TTL: 1 hour...
  private readonly defaultTtlSeconds = 60 * 60;

  private getTenantRolesHashKey(tenantId: number): string {
    return `tenant:${tenantId}:roles:hash`;
  }

  private serializeRole(role: TenantRoleItem): string {
    return JSON.stringify(role);
  }

  private deserializeRole(raw: string): TenantRoleItem {
    const parsed = JSON.parse(raw) as TenantRoleItem;
    return {
      ...parsed,
      createdAt: new Date(parsed.createdAt),
      updatedAt: new Date(parsed.updatedAt),
      deletedAt: parsed.deletedAt ? new Date(parsed.deletedAt) : null,
    };
  }

  /**
   * Fetches active roles for a tenant as a Map<roleId, TenantRoleItem> from a Redis Hash.
   * Falls back to DB on cache miss and populates the hash with TTL.
   */
  async getTenantRoles(
    tenantId: number,
    db: DbClient,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ) {
    const hashKey = this.getTenantRolesHashKey(tenantId);
    const rolesMap = new Map<string, TenantRoleItem>();

    if (redisService) {
      const hashEntries = await redisService.hgetall(hashKey);
      const fieldIds = Object.keys(hashEntries);

      if (fieldIds.length > 0) {
        for (const [id, raw] of Object.entries(hashEntries)) {
          rolesMap.set(id, this.deserializeRole(raw));
        }
        return rolesMap;
      }
    }

    const dbClient = db as unknown as NodePgDatabase<typeof schema>;
    const rows = await dbClient
      .select()
      .from(Roles)
      .where(and(eq(Roles.tenantId, tenantId), isNull(Roles.deletedAt)));

    for (const row of rows) {
      rolesMap.set(row.id, row);
    }

    if (redisService && rolesMap.size > 0) {
      for (const [id, role] of rolesMap.entries()) {
        await redisService.hset(hashKey, id, this.serializeRole(role));
      }
      await redisService.expire(hashKey, ttlSeconds);
    }

    return rolesMap;
  }

  /**
   * Fetches a single active tenant role from the Redis Hash first.
   * Falls back to DB and caches the role in the hash if found.
   */
  async getTenantRoleById(
    tenantId: number,
    roleId: string,
    db: DbClient,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ): Promise<TenantRoleItem | null> {
    const hashKey = this.getTenantRolesHashKey(tenantId);

    if (redisService) {
      const cachedRaw = await redisService.hget(hashKey, roleId);
      if (cachedRaw) {
        return this.deserializeRole(cachedRaw);
      }
    }

    const dbClient = db as unknown as NodePgDatabase<typeof schema>;
    const [foundRole] = await dbClient
      .select()
      .from(Roles)
      .where(
        and(
          eq(Roles.id, roleId),
          eq(Roles.tenantId, tenantId),
          isNull(Roles.deletedAt),
        ),
      )
      .limit(1);

    if (!foundRole) {
      return null;
    }

    if (redisService) {
      await redisService.hset(
        hashKey,
        foundRole.id,
        this.serializeRole(foundRole),
      );
      await redisService.expire(hashKey, ttlSeconds);
    }

    return foundRole;
  }

  toRoleSummary(
    roleId: string | null | undefined,
    rolesMap: Map<string, TenantRoleItem>,
  ) {
    if (!roleId) return null;

    const u = rolesMap.get(roleId);

    if (!u)
      return {
        id: roleId,
        name: 'UNKNOWN',
        status: RoleStatus.PendingApproval,
        permissions: DEFAULT_PERMISSION,
      };

    return {
      id: u.id,
      name: u.name,
      status: u.status,
      permissions: u.permissions,
    };
  }

  /**
   * Upserts a single role into the tenant Redis Hash and refreshes TTL.
   */
  async upsertTenantRoleInCache(
    tenantId: number,
    role: TenantRoleItem,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ): Promise<void> {
    if (!redisService) return;
    const hashKey = this.getTenantRolesHashKey(tenantId);
    await redisService.hset(hashKey, role.id, this.serializeRole(role));
    await redisService.expire(hashKey, ttlSeconds);
  }

  /**
   * Removes a role field from the tenant Redis Hash on soft delete.
   */
  async removeTenantRoleFromCache(
    tenantId: number,
    roleId: string,
    redisService: RedisService | null,
  ): Promise<void> {
    if (!redisService) return;
    const hashKey = this.getTenantRolesHashKey(tenantId);
    await redisService.hdel(hashKey, roleId);
  }

  /**
   * Clears and refreshes the cached tenant role hash from the database.
   */
  async updateTenantRoleCache(
    tenantId: number,
    db: DbClient,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ) {
    const hashKey = this.getTenantRolesHashKey(tenantId);

    if (redisService) {
      await redisService.delete(hashKey);
    }

    return this.getTenantRoles(tenantId, db, redisService, ttlSeconds);
  }
}
