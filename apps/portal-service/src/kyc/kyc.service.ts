import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, isNull } from 'drizzle-orm';

import {
  CustomerRepository,
  KycTierRepository,
  RedisService,
} from '@libs/database';
import { CustomerTier } from '@libs/database/drizzle/enums';
import {
  Customers,
  KycStepInputType,
  KycTiers,
} from '@libs/database/drizzle/schemas';
import {
  calculatePaginationMeta,
  Calculator,
  isDefined,
  isNumber,
  toCamelCase,
  type PortalReqUser,
} from '@libs/common';
import { GUserService } from '@libs/modules';
import { GKycService } from '@libs/modules/kyc/kyc.service';

import { ClientException } from '../common/exceptions';
import {
  ChangeCustomerTierDto,
  CreateKycTierDto,
  GetKycTiersDto,
  UpdateKycTierDto,
} from './dto';

const TIER_RANK: Record<CustomerTier, number> = {
  [CustomerTier.TierZero]: 0,
  [CustomerTier.TierOne]: 1,
  [CustomerTier.TierTwo]: 2,
  [CustomerTier.TierThree]: 3,
};

@Injectable()
export class KycService {
  private readonly DP = 2;
  constructor(
    private readonly kycRepo: KycTierRepository,
    private readonly customerRepo: CustomerRepository,
    private readonly calc: Calculator,
    private readonly gKycService: GKycService,
    private readonly gUserService: GUserService,
    private readonly redisService: RedisService,
  ) {}

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'KCS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }

  private get db() {
    return this.kycRepo.dbClient;
  }

  async createTier(dto: CreateKycTierDto, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const {
      tier,
      customerType,
      singleTransactionLimit,
      dailyTransactionLimit,
      monthlyTransactionLimit,
      name,
      description,
      isActive,
      maxBalanceLimit,
      requiredDocuments,
      steps,
    } = dto;

    const existing = await this.kycRepo.findOne({
      where: and(
        eq(KycTiers.tenantId, tenantId),
        eq(KycTiers.tier, tier),
        eq(KycTiers.customerType, customerType),
        isNull(KycTiers.deletedAt),
      ),
    });

    if (existing) {
      this.throwClientError({
        message: `Active KYC tier ${tier} already exists for ${customerType}. Update or delete it first.`,
        code: 'CT001',
        httpStatus: HttpStatus.CONFLICT,
      });
    }

    const created = await this.kycRepo.create({
      tenantId,
      tier,
      customerType,
      name,
      description: description ?? null,
      steps: Array.isArray(steps) ? steps : [],
      requiredDocuments: Array.isArray(requiredDocuments)
        ? requiredDocuments
        : [],
      singleTransactionLimit: isNumber(singleTransactionLimit)
        ? this.calc.toMinor(singleTransactionLimit)
        : null,
      dailyTransactionLimit: isNumber(dailyTransactionLimit)
        ? this.calc.toMinor(dailyTransactionLimit)
        : null,
      monthlyTransactionLimit: isNumber(monthlyTransactionLimit)
        ? this.calc.toMinor(monthlyTransactionLimit)
        : null,
      maxBalanceLimit: isNumber(maxBalanceLimit)
        ? this.calc.toMinor(maxBalanceLimit)
        : null,
      isActive: isActive ?? true,
      createdBy: user.sub,
      approvedBy: user.sub,
    });

    if (created) {
      await this.gKycService.upsertTenantKycTierInCache(
        tenantId,
        created,
        this.redisService,
      );
    }

    return {
      message: 'KYC tier created',
    };
  }

  async listTiers(query: GetKycTiersDto, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const page = Number(query.page ?? 1);
    const limit = Number(query.limit ?? 10);
    const offset = (page - 1) * limit;

    const tiersMap = await this.gKycService.getTenantKycTiers(
      tenantId,
      this.db,
      this.redisService,
    );

    let items = Array.from(tiersMap.values()).sort(
      (a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier],
    );

    if (query.tier) {
      items = items.filter((t) => t.tier === query.tier);
    }

    if (query.customerType) {
      items = items.filter((t) => t.customerType === query.customerType);
    }

    if (query.search?.trim()) {
      const term = query.search.trim().toLowerCase();
      items = items.filter(
        (t) =>
          t.name.toLowerCase().includes(term) ||
          (t.description?.toLowerCase().includes(term) ?? false),
      );
    }

    const total = items.length;
    const paginatedData = items.slice(offset, offset + limit);

    const usersMap = await this.gUserService.getTenantUsers(
      tenantId,
      this.db,
      this.redisService,
    );

    return {
      data: paginatedData.map((datum) => {
        const {
          tenantId: _tid,
          maxBalanceLimit: maxBalLimit,
          dailyTransactionLimit: dailyTrnxLimit,
          monthlyTransactionLimit: monthlyTrnxLimit,
          singleTransactionLimit: singleTrnxLimit,
          deletedAt: _d,
          createdBy,
          approvedBy,
          ...rest
        } = datum;

        return {
          ...rest,
          maxBalanceLimit: this.resolveBigInt(maxBalLimit),
          singleTransactionLimit: this.resolveBigInt(singleTrnxLimit),
          dailyTransactionLimit: this.resolveBigInt(dailyTrnxLimit),
          monthlyTransactionLimit: this.resolveBigInt(monthlyTrnxLimit),
          createdBy: this.gUserService.toActorSummary(createdBy, usersMap),
          approvedBy: this.gUserService.toActorSummary(approvedBy, usersMap),
        };
      }),
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  private resolveBigInt(val: bigint | null) {
    return isDefined<bigint>(val) ? this.calc.toMajorStr(val, this.DP) : null;
  }

  async getTierById(tierId: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const tier = await this.gKycService.getTenantKycTierById(
      tenantId,
      tierId,
      this.db,
      this.redisService,
    );

    if (!tier) {
      this.throwClientError({
        message: `KYC tier ${tierId} not found`,
        code: 'GTI001',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { tierId },
      });
    }

    const usersMap = await this.gUserService.getTenantUsers(
      tenantId,
      this.db,
      this.redisService,
    );

    const {
      tenantId: _tid,
      maxBalanceLimit: maxBalLimit,
      dailyTransactionLimit: dailyTrnxLimit,
      monthlyTransactionLimit: monthlyTrnxLimit,
      singleTransactionLimit: singleTrnxLimit,
      deletedAt: _d,
      createdBy,
      approvedBy,
      ...rest
    } = tier;

    return {
      ...rest,
      maxBalanceLimit: this.resolveBigInt(maxBalLimit),
      singleTransactionLimit: this.resolveBigInt(singleTrnxLimit),
      dailyTransactionLimit: this.resolveBigInt(dailyTrnxLimit),
      monthlyTransactionLimit: this.resolveBigInt(monthlyTrnxLimit),
      createdBy: this.gUserService.toActorSummary(createdBy, usersMap),
      approvedBy: this.gUserService.toActorSummary(approvedBy, usersMap),
    };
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

  async updateTier({
    tierId,
    dto,
    user,
  }: {
    tierId: string;
    dto: UpdateKycTierDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;

    const existing = await this.kycRepo.findOne({
      where: and(
        eq(KycTiers.id, tierId),
        eq(KycTiers.tenantId, tenantId),
        isNull(KycTiers.deletedAt),
      ),
    });

    if (!existing) {
      this.throwClientError({
        message: `KYC tier ${tierId} not found`,
        code: 'UPT001',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { tierId },
      });
    }

    const {
      dailyTransactionLimit,
      singleTransactionLimit,
      description,
      isActive,
      maxBalanceLimit,
      monthlyTransactionLimit,
      name,
      requiredDocuments,
      steps,
    } = dto;

    const singleLimit = isNumber(singleTransactionLimit)
      ? this.calc.toMinor(singleTransactionLimit)
      : undefined;
    const dailyLimit = isNumber(dailyTransactionLimit)
      ? this.calc.toMinor(dailyTransactionLimit)
      : undefined;
    const monthlyLimit = isNumber(monthlyTransactionLimit)
      ? this.calc.toMinor(monthlyTransactionLimit)
      : undefined;
    const maxBalance = isNumber(maxBalanceLimit)
      ? this.calc.toMinor(maxBalanceLimit)
      : undefined;

    const updated = await this.kycRepo.update(
      and(eq(KycTiers.id, tierId), eq(KycTiers.tenantId, tenantId))!,
      {
        ...(isDefined(name) && { name }),
        ...(isDefined(description) && { description }),
        ...(isDefined(steps) && { steps }),
        ...(isDefined(requiredDocuments) && { requiredDocuments }),
        ...(isDefined(singleLimit) && { singleTransactionLimit: singleLimit }),
        ...(isDefined(dailyLimit) && { dailyTransactionLimit: dailyLimit }),
        ...(isDefined(monthlyLimit) && {
          monthlyTransactionLimit: monthlyLimit,
        }),
        ...(isDefined(maxBalance) && { maxBalanceLimit: maxBalance }),
        ...(isDefined(isActive) && { isActive }),
        approvedBy: user.sub,
        updatedAt: new Date(),
      },
    );

    if (updated) {
      await this.gKycService.upsertTenantKycTierInCache(
        tenantId,
        updated,
        this.redisService,
      );
    }

    return {
      message: 'KYC tier updated',
    };
  }

  async deleteTier(tierId: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const existing = await this.kycRepo.findOne({
      where: and(
        eq(KycTiers.id, tierId),
        eq(KycTiers.tenantId, tenantId),
        isNull(KycTiers.deletedAt),
      ),
    });

    if (!existing) {
      this.throwClientError({
        message: `KYC tier ${tierId} not found`,
        code: 'DET001',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { tierId },
      });
    }

    await this.kycRepo.update(
      and(eq(KycTiers.id, tierId), eq(KycTiers.tenantId, tenantId))!,
      {
        isActive: false,
        deletedAt: new Date(),
        updatedAt: new Date(),
      },
    );

    await this.gKycService.removeTenantKycTierFromCache(
      tenantId,
      tierId,
      this.redisService,
    );

    return { message: 'KYC tier deleted' };
  }

  async upgradeCustomerTier({
    customerId,
    dto,
    user,
  }: {
    customerId: string;
    dto: ChangeCustomerTierDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;

    const customer = await this.customerRepo.findOne({
      where: and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, tenantId),
        isNull(Customers.deletedAt),
      ),
    });

    if (!customer) {
      this.throwClientError({
        message: `Customer ${customerId} not found`,
        code: 'UCT001',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { customerId },
      });
    }

    if (TIER_RANK[dto.targetTier] <= TIER_RANK[customer.tier]) {
      this.throwClientError({
        message: `Target tier ${dto.targetTier} must be higher than current tier ${customer.tier}`,
        code: 'UCT002',
        details: { targetTier: dto.targetTier, currentTier: customer.tier },
      });
    }

    const tierConfig = await this.gKycService.getTenantKycTierByLevel(
      tenantId,
      dto.targetTier,
      customer.type,
      this.db,
      this.redisService,
    );

    if (!tierConfig) {
      this.throwClientError({
        message: `No active KYC tier config found for tier ${dto.targetTier}`,
        code: 'UCT003',
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    const uploadedDocs = new Set(
      (customer.documents ?? []).map((d) => d.type.trim().toUpperCase()),
    );
    const missingDocs = (tierConfig.requiredDocuments ?? []).filter(
      (doc) => !uploadedDocs.has(doc.trim().toUpperCase()),
    );

    if (missingDocs.length > 0) {
      this.throwClientError({
        message: `Missing required documents: ${missingDocs.join(', ')}`,
        code: 'UCT004',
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
      this.throwClientError({
        message: `Missing or invalid required KYC steps: ${invalidOrMissingSteps.map((s) => s.code).join(', ')}`,
        code: 'UCT005',
        details: { invalidOrMissingSteps },
      });
    }

    await this.customerRepo.update(
      and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, tenantId),
        isNull(Customers.deletedAt),
      )!,
      {
        tier: dto.targetTier,
      },
    );

    return {
      message: `Customer upgraded to tier ${dto.targetTier}`,
    };
  }

  async downgradeCustomerTier({
    customerId,
    dto,
    user,
  }: {
    customerId: string;
    dto: ChangeCustomerTierDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;

    const customer = await this.customerRepo.findOne({
      where: and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, tenantId),
        isNull(Customers.deletedAt),
      ),
    });

    if (!customer) {
      this.throwClientError({
        message: `Customer ${customerId} not found`,
        code: 'DCT001',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { customerId },
      });
    }

    if (TIER_RANK[dto.targetTier] >= TIER_RANK[customer.tier]) {
      this.throwClientError({
        message: `Target tier ${dto.targetTier} must be lower than current tier ${customer.tier}`,
        code: 'DCT002',
        details: { targetTier: dto.targetTier, currentTier: customer.tier },
      });
    }

    await this.customerRepo.update(
      and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, tenantId),
        isNull(Customers.deletedAt),
      )!,
      {
        tier: dto.targetTier,
      },
    );

    return {
      message: `Customer downgraded to tier ${dto.targetTier}`,
    };
  }
}
