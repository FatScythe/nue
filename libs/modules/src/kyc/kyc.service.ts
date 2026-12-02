import { HttpStatus, Injectable } from '@nestjs/common';

import { and, asc, eq, gte, isNull, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import moment from 'moment';

import { DbClient, RedisService } from '@libs/database';
import { CustomerTier, CustomerType } from '@libs/database/drizzle/enums';
import * as schema from '@libs/database/drizzle/schemas';
import {
  Accounts,
  Customers,
  KycStepInputType,
  KycTiers,
  Transactions,
} from '@libs/database/drizzle/schemas';
import {
  Calculator,
  CoreException,
  isDefined,
  isNumber,
  toCamelCase,
} from '@libs/common';

export interface CheckCustomerLimitsParams {
  tenantId: number;
  customerId: string;
  accountId: string;
  /** Transaction amount in major units (e.g. "5000.50") */
  amountMajor: string;
  /** Optional current book balance in major units to avoid an extra Accounts lookup */
  accountBookBalanceMajor?: string;
  direction: 'debit' | 'credit';
  referenceDate?: Date;
}

export interface ValidateTierRequirementsInput {
  tenantId: number;
  targetTier: CustomerTier;
  customer: Pick<
    typeof Customers.$inferSelect,
    'type' | 'documents' | 'metadata'
  >;
  tx: DbClient;
  redisService: RedisService | null;
}

export type TenantKycTierItem = typeof KycTiers.$inferSelect;

export const TIER_RANK: Record<CustomerTier, number> = {
  [CustomerTier.TierZero]: 0,
  [CustomerTier.TierOne]: 1,
  [CustomerTier.TierTwo]: 2,
  [CustomerTier.TierThree]: 3,
};

@Injectable()
export class GKycService {
  private throwError(data: {
    code: string;
    message: string;
    httpStatus?: HttpStatus;
    details?: Record<string, unknown>;
  }): never {
    const {
      code,
      message,
      httpStatus = HttpStatus.BAD_REQUEST,
      details,
    } = data;
    throw new CoreException({
      code,
      message,
      layer: 'LIB',
      module: 'KYC',
      httpStatus,
      details,
    });
  }

  private readonly DP = 2;

  /**
   * Validates a customer's active KYC tier limits (single, daily, monthly, max balance).
   * Accepts transaction amount in major units and converts to minor units internally.
   */
  async checkCustomerLimits(
    params: CheckCustomerLimitsParams,
    db: DbClient,
    redisService: RedisService | null,
    calc: Calculator,
  ): Promise<void> {
    const {
      tenantId,
      customerId,
      accountId,
      amountMajor,
      direction,
      accountBookBalanceMajor,
      referenceDate = new Date(),
    } = params;

    const amountMinor = calc.toMinor(amountMajor);

    if (calc.isLessThanOrEqual(amountMinor, 0n)) return;

    const dbClient = db;

    const [customer] = await dbClient
      .select({
        id: Customers.id,
        tier: Customers.tier,
        type: Customers.type,
      })
      .from(Customers)
      .where(
        and(
          eq(Customers.id, customerId),
          eq(Customers.tenantId, tenantId),
          isNull(Customers.deletedAt),
        ),
      )
      .limit(1);

    if (!customer) {
      this.throwError({
        code: 'KYC_CUSTOMER_NOT_FOUND',
        message: `customer ${customerId} not found`,
        httpStatus: HttpStatus.NOT_FOUND,
        details: { customerId },
      });
    }

    const tierConfig = await this.getTenantKycTierByLevel(
      tenantId,
      customer.tier,
      customer.type,
      db,
      redisService,
    );

    if (!tierConfig || !tierConfig.isActive) return;

    // single transaction limit (debit)...
    if (
      direction === 'debit' &&
      tierConfig.singleTransactionLimit !== null &&
      amountMinor > tierConfig.singleTransactionLimit
    ) {
      this.throwError({
        code: 'SINGLE_TRANSACTION_LIMIT_EXCEEDED',
        message: `Amount exceeds single transaction limit for ${customer.tier}`,
        details: {
          tier: customer.tier,
          amount: calc.toMajorStr(amountMinor, this.DP),
          singleTransactionLimit: calc.toMajorStr(
            tierConfig.singleTransactionLimit,
            this.DP,
          ),
        },
      });
    }

    // max balance limit (credit)...
    if (direction === 'credit' && tierConfig.maxBalanceLimit !== null) {
      let currentBalanceMinor: bigint | null = null;

      if (isNumber(accountBookBalanceMajor)) {
        currentBalanceMinor = calc.toMinor(accountBookBalanceMajor);
      } else {
        const [account] = await dbClient
          .select({
            bookBalance: Accounts.bookBalance,
          })
          .from(Accounts)
          .where(
            and(
              eq(Accounts.id, accountId),
              eq(Accounts.tenantId, tenantId),
              isNull(Accounts.deletedAt),
            ),
          )
          .limit(1);

        if (account) {
          currentBalanceMinor = calc.toMinor(account.bookBalance ?? 0);
        }
      }

      if (currentBalanceMinor !== null) {
        const projectedBalanceMinor = BigInt(
          calc.add(currentBalanceMinor, amountMinor),
        );

        if (projectedBalanceMinor > tierConfig.maxBalanceLimit) {
          this.throwError({
            code: 'MAX_BALANCE_LIMIT_EXCEEDED',
            message: `Transaction would exceed maximum balance limit for ${customer.tier}`,
            details: {
              tier: customer.tier,
              projectedBalance: calc.toMajorStr(projectedBalanceMinor, this.DP),
              maxBalanceLimit: calc.toMajorStr(
                tierConfig.maxBalanceLimit,
                this.DP,
              ),
            },
          });
        }
      }
    }

    // daily & monthly debit limits using moment...
    if (
      direction === 'debit' &&
      accountId &&
      (tierConfig.dailyTransactionLimit !== null ||
        tierConfig.monthlyTransactionLimit !== null)
    ) {
      const refMoment = moment(referenceDate);
      const startOfDay = refMoment.clone().startOf('day').toDate();
      const startOfMonth = refMoment.clone().startOf('month').toDate();

      if (tierConfig.dailyTransactionLimit !== null) {
        const [dailyRow] = await dbClient
          .select({
            totalMinor: sql<string>`COALESCE(SUM(${Transactions.amount}), 0)`,
          })
          .from(Transactions)
          .where(
            and(
              eq(Transactions.tenantId, tenantId),
              eq(Transactions.senderAccountId, accountId),
              gte(Transactions.createdAt, startOfDay),
            ),
          );

        const dailySpentMinor = BigInt(dailyRow?.totalMinor ?? '0');
        const projectedDailyMinor = BigInt(
          calc.add(dailySpentMinor, amountMinor),
        );

        if (projectedDailyMinor > tierConfig.dailyTransactionLimit) {
          this.throwError({
            code: 'DAILY_TRANSACTION_LIMIT_EXCEEDED',
            message: `Amount exceeds daily transaction limit for ${customer.tier}`,
            details: {
              tier: customer.tier,
              dailySpent: calc.toMajorStr(dailySpentMinor, this.DP),
              amount: calc.toMajorStr(amountMinor, this.DP),
              dailyLimit: calc.toMajorStr(
                tierConfig.dailyTransactionLimit,
                this.DP,
              ),
            },
          });
        }
      }

      if (tierConfig.monthlyTransactionLimit !== null) {
        const [monthlyRow] = await dbClient
          .select({
            totalMinor: sql<string>`COALESCE(SUM(${Transactions.amount}), 0)`,
          })
          .from(Transactions)
          .where(
            and(
              eq(Transactions.tenantId, tenantId),
              eq(Transactions.senderAccountId, accountId),
              gte(Transactions.createdAt, startOfMonth),
            ),
          );

        const monthlySpentMinor = BigInt(monthlyRow?.totalMinor ?? '0');
        const projectedMonthlyMinor = BigInt(
          calc.add(monthlySpentMinor, amountMinor),
        );

        if (projectedMonthlyMinor > tierConfig.monthlyTransactionLimit) {
          this.throwError({
            code: 'MONTHLY_TRANSACTION_LIMIT_EXCEEDED',
            message: `Amount exceeds monthly transaction limit for ${customer.tier}`,
            details: {
              tier: customer.tier,
              monthlySpent: calc.toMajorStr(monthlySpentMinor, this.DP),
              amount: calc.toMajorStr(amountMinor, this.DP),
              monthlyLimit: calc.toMajorStr(
                tierConfig.monthlyTransactionLimit,
                this.DP,
              ),
            },
          });
        }
      }
    }
  }

  // Default cache TTL: 1 hour
  private readonly defaultTtlSeconds = 60 * 60;

  private getTenantKycTiersHashKey(tenantId: number): string {
    return `tenant:${tenantId}:kyc-tiers:hash`;
  }

  private serializeKycTier(tier: TenantKycTierItem): string {
    return JSON.stringify({
      ...tier,
      singleTransactionLimit: isDefined<bigint>(tier.singleTransactionLimit)
        ? tier.singleTransactionLimit.toString()
        : null,
      dailyTransactionLimit: isDefined<bigint>(tier.dailyTransactionLimit)
        ? tier.dailyTransactionLimit.toString()
        : null,
      monthlyTransactionLimit: isDefined<bigint>(tier.monthlyTransactionLimit)
        ? tier.monthlyTransactionLimit.toString()
        : null,
      maxBalanceLimit: isDefined<bigint>(tier.maxBalanceLimit)
        ? tier.maxBalanceLimit.toString()
        : null,
    });
  }

  private deserializeKycTier(raw: string): TenantKycTierItem {
    const parsed = JSON.parse(raw) as Omit<
      TenantKycTierItem,
      | 'singleTransactionLimit'
      | 'dailyTransactionLimit'
      | 'monthlyTransactionLimit'
      | 'maxBalanceLimit'
    > & {
      singleTransactionLimit: string | null;
      dailyTransactionLimit: string | null;
      monthlyTransactionLimit: string | null;
      maxBalanceLimit: string | null;
    };

    return {
      ...parsed,
      singleTransactionLimit: isDefined<string>(parsed.singleTransactionLimit)
        ? BigInt(parsed.singleTransactionLimit)
        : null,
      dailyTransactionLimit: isDefined<string>(parsed.dailyTransactionLimit)
        ? BigInt(parsed.dailyTransactionLimit)
        : null,
      monthlyTransactionLimit: isDefined<string>(parsed.monthlyTransactionLimit)
        ? BigInt(parsed.monthlyTransactionLimit)
        : null,
      maxBalanceLimit: isDefined<string>(parsed.maxBalanceLimit)
        ? BigInt(parsed.maxBalanceLimit)
        : null,
      createdAt: new Date(parsed.createdAt),
      updatedAt: new Date(parsed.updatedAt),
      deletedAt: parsed.deletedAt ? new Date(parsed.deletedAt) : null,
    };
  }

  /**
   * Fetches active KYC tiers for a tenant as a Map<tierId, TenantKycTierItem> from a Redis Hash.
   * Falls back to DB on cache miss and populates the hash with TTL.
   */
  async getTenantKycTiers(
    tenantId: number,
    db: DbClient,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ) {
    const hashKey = this.getTenantKycTiersHashKey(tenantId);
    const tiersMap = new Map<string, TenantKycTierItem>();

    if (redisService) {
      const hashEntries = await redisService.hgetall(hashKey);
      const fieldIds = Object.keys(hashEntries);

      if (fieldIds.length > 0) {
        for (const [id, raw] of Object.entries(hashEntries)) {
          tiersMap.set(id, this.deserializeKycTier(raw));
        }
        return tiersMap;
      }
    }

    const dbClient = db as unknown as NodePgDatabase<typeof schema>;
    const rows = await dbClient
      .select()
      .from(KycTiers)
      .where(and(eq(KycTiers.tenantId, tenantId), isNull(KycTiers.deletedAt)))
      .orderBy(asc(KycTiers.tier));

    for (const row of rows) {
      tiersMap.set(row.id, row);
    }

    if (redisService && tiersMap.size > 0) {
      for (const [id, tier] of tiersMap.entries()) {
        await redisService.hset(hashKey, id, this.serializeKycTier(tier));
      }
      await redisService.expire(hashKey, ttlSeconds);
    }

    return tiersMap;
  }

  /**
   * Fetches a single active tenant KYC tier by ID from the Redis Hash first.
   * Falls back to DB and caches the tier in the hash if found.
   */
  async getTenantKycTierById(
    tenantId: number,
    tierId: string,
    db: DbClient,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ): Promise<TenantKycTierItem | null> {
    const hashKey = this.getTenantKycTiersHashKey(tenantId);

    if (redisService) {
      const cachedRaw = await redisService.hget(hashKey, tierId);
      if (cachedRaw) {
        return this.deserializeKycTier(cachedRaw);
      }
    }

    const dbClient = db as unknown as NodePgDatabase<typeof schema>;
    const [foundTier] = await dbClient
      .select()
      .from(KycTiers)
      .where(
        and(
          eq(KycTiers.id, tierId),
          eq(KycTiers.tenantId, tenantId),
          isNull(KycTiers.deletedAt),
        ),
      )
      .limit(1);

    if (!foundTier) {
      return null;
    }

    if (redisService) {
      await redisService.hset(
        hashKey,
        foundTier.id,
        this.serializeKycTier(foundTier),
      );
      await redisService.expire(hashKey, ttlSeconds);
    }

    return foundTier;
  }

  /**
   * Resolves the active KYC tier config for a tenant + tier level + customer type.
   */
  async getTenantKycTierByLevel(
    tenantId: number,
    tier: CustomerTier,
    customerType: CustomerType | null,
    db: DbClient,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ): Promise<TenantKycTierItem | null> {
    const tiersMap = await this.getTenantKycTiers(
      tenantId,
      db,
      redisService,
      ttlSeconds,
    );

    for (const item of tiersMap.values()) {
      if (
        item.isActive &&
        item.tier === tier &&
        (item.customerType ?? null) === (customerType ?? null)
      ) {
        return item;
      }
    }

    return null;
  }

  /**
   * Upserts a single KYC tier into the tenant Redis Hash and refreshes TTL.
   */
  async upsertTenantKycTierInCache(
    tenantId: number,
    tier: TenantKycTierItem,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ): Promise<void> {
    if (!redisService) return;
    const hashKey = this.getTenantKycTiersHashKey(tenantId);
    await redisService.hset(hashKey, tier.id, this.serializeKycTier(tier));
    await redisService.expire(hashKey, ttlSeconds);
  }

  /**
   * Removes a KYC tier field from the tenant Redis Hash on soft delete.
   */
  async removeTenantKycTierFromCache(
    tenantId: number,
    tierId: string,
    redisService: RedisService | null,
  ): Promise<void> {
    if (!redisService) return;
    const hashKey = this.getTenantKycTiersHashKey(tenantId);
    await redisService.hdel(hashKey, tierId);
  }

  /**
   * Clears and refreshes the cached tenant KYC tiers hash from the database.
   */
  async updateTenantKycTierCache(
    tenantId: number,
    db: DbClient,
    redisService: RedisService | null,
    ttlSeconds: number = this.defaultTtlSeconds,
  ) {
    const hashKey = this.getTenantKycTiersHashKey(tenantId);

    if (redisService) {
      await redisService.delete(hashKey);
    }

    return this.getTenantKycTiers(tenantId, db, redisService, ttlSeconds);
  }

  async validateTierRequirements({
    tenantId,
    targetTier,
    customer,
    tx,
    redisService,
  }: ValidateTierRequirementsInput): Promise<void> {
    const tierConfig = await this.getTenantKycTierByLevel(
      tenantId,
      targetTier,
      customer.type,
      tx,
      redisService,
    );

    if (!tierConfig) {
      this.throwError({
        message: `No active KYC tier config found for tier ${targetTier}`,
        code: 'KYC_TIER_CONFIG_NOT_FOUND',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { targetTier, customerType: customer.type },
      });
    }

    const uploadedDocs = new Set(
      (customer.documents ?? []).map((d) => d.type.trim().toUpperCase()),
    );
    const missingDocs = (tierConfig.requiredDocuments ?? []).filter(
      (doc) => !uploadedDocs.has(doc.trim().toUpperCase()),
    );

    if (missingDocs.length > 0) {
      this.throwError({
        message: `Missing required documents: ${missingDocs.join(', ')}`,
        code: 'KYC_MISSING_REQUIRED_DOCUMENTS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { missingDocs },
      });
    }

    const currentMetadata = customer.metadata ?? {};
    const combinedValues: Record<string, unknown> = {
      ...currentMetadata,
      ...(currentMetadata.kyc ?? {}),
    };

    const sortedSteps = [...(tierConfig.steps ?? [])].sort(
      (a, b) => a.order - b.order,
    );

    const invalidOrMissingSteps: Array<{
      code: string;
      label: string;
      expectedType?: KycStepInputType;
    }> = [];

    for (const step of sortedSteps) {
      if (!step.required) continue;

      const value = this.resolveStepValue(step.code, combinedValues);
      if (!this.isValidStepValue(value, step.inputType)) {
        invalidOrMissingSteps.push({
          code: step.code,
          label: step.label,
          expectedType: step.inputType,
        });
      }
    }

    if (invalidOrMissingSteps.length > 0) {
      this.throwError({
        message: `Missing or invalid required KYC steps: ${invalidOrMissingSteps.map((s) => s.code).join(', ')}`,
        code: 'KYC_INVALID_OR_MISSING_STEPS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { invalidOrMissingSteps },
      });
    }
  }

  private isValidStepValue(
    value: unknown,

    inputType?: KycStepInputType,
  ): boolean {
    if (value === null || value === undefined) return false;

    switch (inputType) {
      case 'string':
        return typeof value === 'string' && value.trim().length > 0;

      case 'date': {
        if (typeof value !== 'string' || !value.trim()) return false;

        return !Number.isNaN(Date.parse(value));
      }

      case 'url': {
        if (typeof value !== 'string' || !value.trim()) return false;

        try {
          new URL(value);

          return true;
        } catch {
          return false;
        }
      }

      case 'object':
        return (
          typeof value === 'object' &&
          !Array.isArray(value) &&
          Object.keys(value as Record<string, unknown>).length > 0
        );

      default:
        if (typeof value === 'string') return value.trim().length > 0;

        if (typeof value === 'object') return Object.keys(value).length > 0;

        return Boolean(value);
    }
  }

  private resolveStepValue(
    stepCode: string,

    sources: Record<string, unknown>,
  ): unknown {
    if (sources[stepCode] !== undefined) {
      return sources[stepCode];
    }

    const camelKey = toCamelCase(stepCode);

    return sources[camelKey];
  }
}
