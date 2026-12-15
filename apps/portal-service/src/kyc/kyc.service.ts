import { Injectable } from '@nestjs/common';

import { and, eq, isNull } from 'drizzle-orm';

import {
  CustomerRepository,
  KycTierRepository,
  RedisService,
} from '@libs/database';
import { Customers, KycTiers } from '@libs/database/drizzle/schemas';
import {
  calculatePaginationMeta,
  Calculator,
  isDefined,
  isNumber,
  type PortalReqUser,
} from '@libs/common';
import { ChangeCustomerTierDto } from '@libs/common/dto';
import {
  GCustomerService,
  GKycService,
  GUserService,
  TIER_RANK,
} from '@libs/modules';

import {
  throwBadRequest,
  throwConflict,
  throwForbidden,
  throwNotFound,
} from '../common/exceptions';
import { CreateKycTierDto, GetKycTiersDto, UpdateKycTierDto } from './dto';

@Injectable()
export class KycService {
  private readonly DP = 2;
  constructor(
    private readonly kycRepo: KycTierRepository,
    private readonly customerRepo: CustomerRepository,
    private readonly calc: Calculator,
    private readonly gKycService: GKycService,
    private readonly gUserService: GUserService,
    private readonly gCustomerService: GCustomerService,
    private readonly redisService: RedisService,
  ) {}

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
      throwConflict(
        `Active KYC tier ${tier} already exists for ${customerType}. Update or delete it first.`,
        'CT001',
      );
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
      throwNotFound('KYC tier not found', 'GTI001', { tierId });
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
      throwNotFound('KYC tier not found', 'UPT001', { tierId });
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
      throwBadRequest(`KYC tier ${tierId} not found`, 'DET001', { tierId });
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
      throwNotFound('Customer not found', 'UCT001', {
        customerId,
      });
    }

    const canOverrideKyc = Boolean(user?.role?.permissions?.kyc?.approve);

    // block only if the user explicitly requested a bypass without `Kyc.approve`...
    if (dto.skipKycValidation && !canOverrideKyc) {
      throwForbidden(
        'You do not have permission to bypass KYC tier requirements',
        'KYC_OVERRIDE_FORBIDDEN',
      );
    }

    const skipValidation = Boolean(dto.skipKycValidation && canOverrideKyc);

    if (!skipValidation) {
      await this.gKycService.validateTierRequirements({
        tenantId,
        targetTier: dto.targetTier,
        customer,
        tx: this.db,
        redisService: this.redisService,
      });
    }

    await this.gCustomerService.upgradeCustomerTier(
      {
        customer,
        tenantId,
        targetTier: dto.targetTier,
        officeId: null, // TODO: user.officeId,
      },
      this.db,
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
    await this.gCustomerService.downgradeCustomerTier(
      {
        customerId,
        tenantId: user.tenantId!,
        targetTier: dto.targetTier,
        officeId: null, // TODO: user.officeId,
      },
      this.db,
    );

    return {
      message: `Customer downgraded to tier ${dto.targetTier}`,
    };
  }
}
