import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, ilike, inArray, isNull } from 'drizzle-orm';

import {
  ACCOUNT_PRODUCT_PROTECTED_FIELDS,
  AccountOverrideEntry,
  AccountProductRepository,
  AccountProducts,
  AccountProductStatus,
  AccountProductType,
  Accounts,
  AccountTenorUnit,
  ChargeCalculationType,
  ChargeTime,
  Currency,
  GeneralLedgers,
  LoanDetails,
  MoratoriumType,
  RedisService,
  SavingsDetails,
} from '@libs/database';
import {
  calculatePaginationMeta,
  Calculator,
  PortalReqUser,
} from '@libs/common';
import { GUserService } from '@libs/modules';

import { ApiErrorCode } from '@app/api-service/src/common/enums';

import { ClientException } from '../common/exceptions';
import {
  AccountOverrideItemDto,
  CreateLoanProductDto,
  CreateSavingsProductDto,
  GetAllProducts,
  UpdateAccountOverridesDto,
  UpdateAccountProductDto,
} from './dto';

@Injectable()
export class AccountProductService {
  private readonly glOverrideFields = new Set([
    'controlGlAccountId',
    'incomeGlAccountId',
    'expenseGlAccountId',
    'feeIncomeGlAccountId',
    'charityGlAccountId',
  ]);

  private readonly protectedOverrideFields = new Set(
    ACCOUNT_PRODUCT_PROTECTED_FIELDS,
  );

  constructor(
    private readonly accountProductRepo: AccountProductRepository,
    private readonly calc: Calculator,
    private readonly redisService: RedisService,
    private readonly gUserService: GUserService,
  ) {}

  private get db() {
    return this.accountProductRepo.dbClient;
  }

  private throwClientError(
    message: string,
    code: string = 'APS',
    httpStatus: HttpStatus = HttpStatus.BAD_REQUEST,
    details?: Record<string, unknown>,
  ): never {
    throw new ClientException(message, code, details, httpStatus);
  }

  private async resolveGlCodesToIds(
    codes: Array<string | null | undefined>,
    tenantId: number,
  ) {
    const normalizedCodes = Array.from(
      new Set(
        codes.map((c) => c?.trim()).filter((c): c is string => Boolean(c)),
      ),
    );

    const codeToId = new Map<string, string>();
    if (normalizedCodes.length === 0) {
      return codeToId;
    }

    const rows = await this.db
      .select({
        id: GeneralLedgers.id,
        code: GeneralLedgers.code,
      })
      .from(GeneralLedgers)
      .where(
        and(
          eq(GeneralLedgers.tenantId, tenantId),
          isNull(GeneralLedgers.deletedAt),
          inArray(GeneralLedgers.code, normalizedCodes),
        ),
      );

    for (const row of rows) {
      codeToId.set(row.code, row.id);
    }

    const missing = normalizedCodes.filter((code) => !codeToId.has(code));
    if (missing.length > 0) {
      this.throwClientError(
        `GL account(s) not found for code(s): ${missing.join(', ')}`,
        'GL_ACCOUNT_NOT_FOUND',
        HttpStatus.NOT_FOUND,
        { missingGlCodes: missing, tenantId },
      );
    }

    return codeToId;
  }

  private mapGlCodeToId(
    code: string | null | undefined,
    codeToId: Map<string, string>,
  ): string | null {
    const trimmed = code?.trim();
    if (!trimmed) {
      return null;
    }
    return codeToId.get(trimmed) ?? null;
  }

  async createSavingsProduct(
    dto: CreateSavingsProductDto,
    user: PortalReqUser,
  ) {
    const { sub } = user;
    const tenantId = user.tenantId!;
    const productCode = dto.code.trim();

    const existing = await this.accountProductRepo.exists(
      and(
        eq(AccountProducts.tenantId, tenantId),
        eq(AccountProducts.code, productCode),
        isNull(AccountProducts.deletedAt),
      ),
    );

    if (existing) {
      this.throwClientError(
        `account product with code "${dto.code}" already exists`,
        'CSP001',
        HttpStatus.CONFLICT,
        { code: dto.code },
      );
    }

    const glMap = await this.resolveGlCodesToIds(
      [
        dto.controlGlCode,
        dto.incomeGlCode,
        dto.expenseGlCode,
        dto.feeIncomeGlCode,
        dto.charityGlCode,
      ],
      tenantId,
    );

    const now = new Date();
    await this.accountProductRepo.create({
      tenantId,
      name: dto.name.trim(),
      code: productCode,
      description: dto.description ?? null,
      type: AccountProductType.Savings,
      status: dto.status ?? AccountProductStatus.Draft,
      overridableFields: dto.overridableFields ?? ['*'],
      isShariaCompliant: dto.isShariaCompliant ?? false,
      shariaContractType: dto.shariaContractType ?? null,
      supportedCurrencies: dto.supportedCurrencies ?? [Currency.Ngn],
      minBalance: this.calc.toMinor(dto.minBalance ?? '0'),
      minInitialDeposit: this.calc.toMinor(dto.minInitialDeposit ?? '0'),
      minAmount:
        dto.minAmount != null ? this.calc.toMinor(dto.minAmount) : null,
      maxAmount:
        dto.maxAmount != null ? this.calc.toMinor(dto.maxAmount) : null,
      defaultRate: dto.defaultRate ?? '0.00',
      customerProfitShareRatio: dto.customerProfitShareRatio ?? null,
      bankProfitShareRatio: dto.bankProfitShareRatio ?? null,
      minTenor: dto.minTenor ?? null,
      maxTenor: dto.maxTenor ?? null,
      tenorUnit: dto.tenorUnit ?? AccountTenorUnit.Months,
      allowOverdraft: dto.allowOverdraft ?? false,
      overdraftLimit: this.calc.toMinor(dto.overdraftLimit ?? '0'),
      overdraftRate: dto.overdraftRate ?? '0.00',
      adminFee: this.calc.toMinor(dto.adminFee ?? '0'),
      lateFeeAmount: this.calc.toMinor(dto.lateFeeAmount ?? '0'),
      earlyLiquidationPenaltyRate: dto.earlyLiquidationPenaltyRate ?? '0.00',
      controlGlAccountId: this.mapGlCodeToId(dto.controlGlCode, glMap),
      incomeGlAccountId: this.mapGlCodeToId(dto.incomeGlCode, glMap),
      expenseGlAccountId: this.mapGlCodeToId(dto.expenseGlCode, glMap),
      feeIncomeGlAccountId: this.mapGlCodeToId(dto.feeIncomeGlCode, glMap),
      charityGlAccountId: this.mapGlCodeToId(dto.charityGlCode, glMap),
      metadata: dto.metadata ?? {},
      createdBy: sub,
      approvedBy: sub,
      createdAt: now,
      updatedAt: now,
    });

    return { message: 'Savings product created sucessfully' };
  }

  async createLoanProduct(dto: CreateLoanProductDto, user: PortalReqUser) {
    const { sub } = user;
    const tenantId = user.tenantId!;
    const productCode = dto.code.trim();

    const existing = await this.accountProductRepo.exists(
      and(
        eq(AccountProducts.tenantId, tenantId),
        eq(AccountProducts.code, productCode),
        isNull(AccountProducts.deletedAt),
      ),
    );
    if (existing) {
      this.throwClientError(
        `account product with code "${dto.code}" already exists`,
        'CLP001',
        HttpStatus.CONFLICT,
        { code: dto.code },
      );
    }

    const glMap = await this.resolveGlCodesToIds(
      [
        dto.controlGlCode,
        dto.incomeGlCode,
        dto.expenseGlCode,
        dto.feeIncomeGlCode,
        dto.charityGlCode,
      ],
      tenantId,
    );

    const now = new Date();
    await this.accountProductRepo.create({
      tenantId,
      name: dto.name.trim(),
      code: productCode,
      description: dto.description ?? null,
      type: AccountProductType.Loan,
      status: dto.status ?? AccountProductStatus.Draft,
      overridableFields: dto.overridableFields ?? ['*'],
      isShariaCompliant: dto.isShariaCompliant ?? false,
      shariaContractType: dto.shariaContractType ?? null,
      supportedCurrencies: dto.supportedCurrencies ?? [Currency.Ngn],
      minBalance: BigInt(dto.minBalance ?? '0'),
      minInitialDeposit: BigInt(dto.minInitialDeposit ?? '0'),
      minAmount: dto.minAmount != null ? BigInt(dto.minAmount) : null,
      maxAmount: dto.maxAmount != null ? BigInt(dto.maxAmount) : null,
      defaultRate: dto.defaultRate ?? '0.00',
      customerProfitShareRatio: dto.customerProfitShareRatio ?? null,
      bankProfitShareRatio: dto.bankProfitShareRatio ?? null,
      minTenor: dto.minTenor ?? null,
      maxTenor: dto.maxTenor ?? null,
      tenorUnit: dto.tenorUnit ?? AccountTenorUnit.Months,
      allowOverdraft: dto.allowOverdraft ?? false,
      overdraftLimit: BigInt(dto.overdraftLimit ?? '0'),
      overdraftRate: dto.overdraftRate ?? '0.00',
      adminFee: BigInt(dto.adminFee ?? '0'),
      lateFeeAmount: BigInt(dto.lateFeeAmount ?? '0'),
      earlyLiquidationPenaltyRate: dto.earlyLiquidationPenaltyRate ?? '0.00',
      chargeCalculationType:
        dto.chargeCalculationType ?? ChargeCalculationType.Fixed,
      chargeTime: dto.chargeTime ?? ChargeTime.Upfront,
      chargeValue: dto.chargeValue ?? null,
      repaymentFrequency: dto.repaymentFrequency ?? null,
      repaymentProcessingStrategy: dto.repaymentProcessingStrategy ?? null,
      interestRateType: dto.interestRateType ?? null,
      moratoriumPeriod: dto.moratoriumPeriod ?? 0,
      moratoriumType: dto.moratoriumType ?? MoratoriumType.None,
      controlGlAccountId: this.mapGlCodeToId(dto.controlGlCode, glMap),
      incomeGlAccountId: this.mapGlCodeToId(dto.incomeGlCode, glMap),
      expenseGlAccountId: this.mapGlCodeToId(dto.expenseGlCode, glMap),
      feeIncomeGlAccountId: this.mapGlCodeToId(dto.feeIncomeGlCode, glMap),
      charityGlAccountId: this.mapGlCodeToId(dto.charityGlCode, glMap),
      metadata: dto.metadata ?? {},
      createdBy: sub,
      approvedBy: sub,
      createdAt: now,
      updatedAt: now,
    });

    return { message: 'Loan product created sucessfully' };
  }

  async findProductById(id: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const product = await this.accountProductRepo.findOne({
      where: and(
        eq(AccountProducts.id, id),
        eq(AccountProducts.tenantId, tenantId),
        isNull(AccountProducts.deletedAt),
      ),
    });

    if (!product) {
      this.throwClientError(
        `account product ${id} not found`,
        'PID001',
        HttpStatus.NOT_FOUND,
        { productId: id },
      );
    }

    const usersMap = await this.gUserService.getTenantUsers(
      tenantId,
      this.db,
      this.redisService,
    );

    const {
      tenantId: _t,
      deletedAt: _d,
      createdBy,
      approvedBy,
      ...rest
    } = product;

    return {
      ...rest,
      createdBy: this.gUserService.toActorSummary(createdBy, usersMap),
      approvedBy: this.gUserService.toActorSummary(approvedBy, usersMap),
    };
  }

  async findAllProducts(query: GetAllProducts, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const { code, name } = query;
    const page = Number(query.page ?? '1');
    const limit = Number(query.limit ?? '10');
    const offset = (page - 1) * limit;

    const conditions = [
      eq(AccountProducts.tenantId, tenantId),
      isNull(AccountProducts.deletedAt),
    ];

    if (name?.trim()) {
      conditions.push(ilike(AccountProducts.name, `%${name.trim()}%`));
    }
    if (code?.trim()) {
      conditions.push(ilike(AccountProducts.code, `%${code.trim()}%`));
    }

    const [products, total] = await this.accountProductRepo.findAndCount({
      where: and(...conditions),
      offset,
      limit,
    });

    const usersMap = await this.gUserService.getTenantUsers(
      tenantId,
      this.db,
      this.redisService,
    );

    return {
      data: products.map((product) => {
        const {
          tenantId: _t,
          deletedAt: _d,
          createdBy,
          approvedBy,
          ...rest
        } = product;

        return {
          ...rest,
          createdBy: this.gUserService.toActorSummary(createdBy, usersMap),
          approvedBy: this.gUserService.toActorSummary(approvedBy, usersMap),
        };
      }),
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async updateProduct({
    productId,
    dto,
    user,
  }: {
    productId: string;
    dto: UpdateAccountProductDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;
    const existing = await this.findProductById(productId, user);

    const glMap = await this.resolveGlCodesToIds(
      [
        dto.controlGlCode,
        dto.incomeGlCode,
        dto.expenseGlCode,
        dto.feeIncomeGlCode,
        dto.charityGlCode,
      ],
      tenantId,
    );

    const updateValues: Partial<typeof AccountProducts.$inferInsert> = {};

    if (dto.name !== undefined) updateValues.name = dto.name.trim();
    if (dto.code !== undefined) updateValues.code = dto.code.trim();
    if (dto.description !== undefined)
      updateValues.description = dto.description;
    if (dto.status !== undefined) updateValues.status = dto.status;
    if (dto.overridableFields !== undefined)
      updateValues.overridableFields = dto.overridableFields;
    if (dto.isShariaCompliant !== undefined)
      updateValues.isShariaCompliant = dto.isShariaCompliant;
    if (dto.shariaContractType !== undefined)
      updateValues.shariaContractType = dto.shariaContractType;
    if (dto.supportedCurrencies !== undefined)
      updateValues.supportedCurrencies = dto.supportedCurrencies;
    if (dto.minBalance !== undefined)
      updateValues.minBalance = this.calc.toMinor(dto.minBalance);
    if (dto.minInitialDeposit !== undefined)
      updateValues.minInitialDeposit = this.calc.toMinor(dto.minInitialDeposit);
    if (dto.minAmount !== undefined)
      updateValues.minAmount =
        dto.minAmount != null ? this.calc.toMinor(dto.minAmount) : null;
    if (dto.maxAmount !== undefined)
      updateValues.maxAmount =
        dto.maxAmount != null ? this.calc.toMinor(dto.maxAmount) : null;
    if (dto.defaultRate !== undefined)
      updateValues.defaultRate = dto.defaultRate;
    if (dto.customerProfitShareRatio !== undefined)
      updateValues.customerProfitShareRatio = dto.customerProfitShareRatio;
    if (dto.bankProfitShareRatio !== undefined)
      updateValues.bankProfitShareRatio = dto.bankProfitShareRatio;
    if (dto.minTenor !== undefined) updateValues.minTenor = dto.minTenor;
    if (dto.maxTenor !== undefined) updateValues.maxTenor = dto.maxTenor;
    if (dto.tenorUnit !== undefined) updateValues.tenorUnit = dto.tenorUnit;
    if (dto.allowOverdraft !== undefined)
      updateValues.allowOverdraft = dto.allowOverdraft;
    if (dto.overdraftLimit !== undefined)
      updateValues.overdraftLimit = this.calc.toMinor(dto.overdraftLimit);
    if (dto.overdraftRate !== undefined)
      updateValues.overdraftRate = dto.overdraftRate;
    if (dto.adminFee !== undefined)
      updateValues.adminFee = this.calc.toMinor(dto.adminFee);
    if (dto.lateFeeAmount !== undefined)
      updateValues.lateFeeAmount = this.calc.toMinor(dto.lateFeeAmount);
    if (dto.earlyLiquidationPenaltyRate !== undefined)
      updateValues.earlyLiquidationPenaltyRate =
        dto.earlyLiquidationPenaltyRate;
    if (dto.chargeCalculationType !== undefined)
      updateValues.chargeCalculationType = dto.chargeCalculationType;
    if (dto.chargeTime !== undefined) updateValues.chargeTime = dto.chargeTime;
    if (dto.chargeValue !== undefined)
      updateValues.chargeValue = dto.chargeValue;
    if (dto.repaymentFrequency !== undefined)
      updateValues.repaymentFrequency = dto.repaymentFrequency;
    if (dto.repaymentProcessingStrategy !== undefined)
      updateValues.repaymentProcessingStrategy =
        dto.repaymentProcessingStrategy;
    if (dto.interestRateType !== undefined)
      updateValues.interestRateType = dto.interestRateType;
    if (dto.moratoriumPeriod !== undefined)
      updateValues.moratoriumPeriod = dto.moratoriumPeriod;
    if (dto.moratoriumType !== undefined)
      updateValues.moratoriumType = dto.moratoriumType;
    if (dto.controlGlCode !== undefined)
      updateValues.controlGlAccountId = this.mapGlCodeToId(
        dto.controlGlCode,
        glMap,
      );
    if (dto.incomeGlCode !== undefined)
      updateValues.incomeGlAccountId = this.mapGlCodeToId(
        dto.incomeGlCode,
        glMap,
      );
    if (dto.expenseGlCode !== undefined)
      updateValues.expenseGlAccountId = this.mapGlCodeToId(
        dto.expenseGlCode,
        glMap,
      );
    if (dto.feeIncomeGlCode !== undefined)
      updateValues.feeIncomeGlAccountId = this.mapGlCodeToId(
        dto.feeIncomeGlCode,
        glMap,
      );
    if (dto.charityGlCode !== undefined)
      updateValues.charityGlAccountId = this.mapGlCodeToId(
        dto.charityGlCode,
        glMap,
      );
    if (dto.metadata !== undefined) updateValues.metadata = dto.metadata;

    await this.accountProductRepo.update(
      and(
        eq(AccountProducts.id, existing.id),
        eq(AccountProducts.tenantId, tenantId),
      )!,
      updateValues,
    );

    return { message: 'Product updated sucessfully' };
  }

  async updateProductStatus(
    id: string,
    status: AccountProductStatus.Inactive | AccountProductStatus.Deprecated,
    user: PortalReqUser,
  ) {
    const tenantId = user.tenantId!;

    const existing = await this.accountProductRepo.findOne({
      where: and(
        eq(AccountProducts.id, id),
        eq(AccountProducts.tenantId, tenantId),
        isNull(AccountProducts.deletedAt),
      ),
    });

    if (!existing) {
      this.throwClientError(
        `account product ${id} not found`,
        'UPS001',
        HttpStatus.NOT_FOUND,
        { productId: id },
      );
    }

    await this.accountProductRepo.update(
      and(
        eq(AccountProducts.id, id),
        eq(AccountProducts.tenantId, tenantId),
        isNull(AccountProducts.deletedAt),
      )!,
      { status },
    );

    return { message: `Product status updated to ${status}` };
  }

  async deleteProduct(id: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const now = new Date();

    const existing = await this.accountProductRepo.findOne({
      where: and(
        eq(AccountProducts.id, id),
        eq(AccountProducts.tenantId, tenantId),
        isNull(AccountProducts.deletedAt),
      ),
    });

    if (!existing) {
      this.throwClientError(
        `account product ${id} not found`,
        'DEP001',
        HttpStatus.NOT_FOUND,
        { productId: id },
      );
    }

    const deletedCode = existing.code.startsWith(`DEL_${id}_`)
      ? existing.code
      : `DEL_${id}_${existing.code}`;

    const deletedName = existing.name.startsWith(`DEL_${id}_`)
      ? existing.name
      : `DEL_${id}_${existing.name}`;

    await this.accountProductRepo.update(
      and(
        eq(AccountProducts.id, id),
        eq(AccountProducts.tenantId, tenantId),
        isNull(AccountProducts.deletedAt),
      )!,
      {
        code: deletedCode,
        name: deletedName,
        status: AccountProductStatus.Inactive,
        deletedAt: now,
      },
    );

    return { message: 'Product deleted sucessfully' };
  }

  private async resolveNextOverrides(params: {
    existingOverrides: AccountOverrideEntry[] | null | undefined;
    incoming: AccountOverrideItemDto[];
    allowedFields: readonly string[] | null | undefined;
    detailRecord: Record<string, unknown>;
    productRecord: Record<string, unknown>;
    actorId: string;
    tenantId: number;
  }): Promise<AccountOverrideEntry[]> {
    const allowsWildcard =
      Array.isArray(params.allowedFields) && params.allowedFields.includes('*');

    const allowedSet = new Set(
      Array.isArray(params.allowedFields) ? params.allowedFields : [],
    );

    const glCodesToResolve = params.incoming
      .filter(
        (item) =>
          this.glOverrideFields.has(item.field) &&
          typeof item.glCode === 'string' &&
          item.glCode.trim().length > 0,
      )
      .map((item) => item.glCode!.trim());

    const glMap = await this.resolveGlCodesToIds(
      glCodesToResolve,
      params.tenantId,
    );

    const existingMap = new Map<string, AccountOverrideEntry>();
    if (Array.isArray(params.existingOverrides)) {
      for (const entry of params.existingOverrides) {
        if (entry?.field) {
          existingMap.set(entry.field, entry);
        }
      }
    }

    const nowIso = new Date().toISOString();

    for (const item of params.incoming) {
      if (this.protectedOverrideFields.has(item.field)) {
        this.throwClientError(
          `field "${item.field}" cannot be overridden`,
          'RNO001',
          HttpStatus.BAD_REQUEST,
          { field: item.field },
        );
      }

      if (!allowsWildcard && !allowedSet.has(item.field)) {
        this.throwClientError(
          `field "${item.field}" is not permitted by product overridableFields`,
          'RNO002',
          HttpStatus.BAD_REQUEST,
          {
            field: item.field,
            overridableFields: params.allowedFields ?? [],
          },
        );
      }

      const resolvedValue =
        this.glOverrideFields.has(item.field) && item.glCode !== undefined
          ? this.mapGlCodeToId(item.glCode, glMap)
          : (item.value ?? null);

      const prevEntry = existingMap.get(item.field);
      const previousValue =
        prevEntry !== undefined
          ? ((prevEntry as unknown as { newValue?: unknown; value?: unknown })
              .newValue ??
            (prevEntry as unknown as { value?: unknown }).value ??
            '')
          : (params.detailRecord[item.field] ??
            params.productRecord[item.field] ??
            '');

      existingMap.set(item.field, {
        field: item.field,
        value: resolvedValue,
        newValue: resolvedValue,
        previousValue: this.serializeOverrideValue(previousValue),
        approvedBy: params.actorId,
        createdAt: nowIso,
        reason: item.reason?.trim() ?? '',
      } as unknown as AccountOverrideEntry);
    }

    return Array.from(existingMap.values());
  }

  private serializeOverrideValue(val: unknown): string {
    if (val === null || val === undefined) {
      return '';
    }
    if (typeof val === 'string') {
      return val;
    }
    if (
      typeof val === 'number' ||
      typeof val === 'boolean' ||
      typeof val === 'bigint'
    ) {
      return String(val);
    }
    if (val instanceof Date) {
      return val.toISOString();
    }
    return JSON.stringify(val);
  }

  private async getAccountWithProduct(accountId: string, tenantId: number) {
    const [account] = await this.db
      .select()
      .from(Accounts)
      .where(
        and(
          eq(Accounts.id, accountId),
          eq(Accounts.tenantId, tenantId),
          isNull(Accounts.deletedAt),
        ),
      );

    if (!account) {
      this.throwClientError(
        `account ${accountId} not found`,
        ApiErrorCode.InvalidAccount,
        HttpStatus.NOT_FOUND,
        { accountId, tenantId },
      );
    }

    if (!account.productId) {
      this.throwClientError(
        `account ${accountId} has no product assigned`,
        'GACP001',
        HttpStatus.BAD_REQUEST,
        { accountId, tenantId },
      );
    }

    const product = await this.accountProductRepo.findOne({
      where: and(
        eq(AccountProducts.id, account.productId),
        eq(AccountProducts.tenantId, tenantId),
        isNull(AccountProducts.deletedAt),
      ),
    });

    if (!product) {
      this.throwClientError(
        `account product ${account.productId} not found`,
        'GACP002',
        HttpStatus.NOT_FOUND,
        { accountId, productId: account.productId, tenantId },
      );
    }

    return { account, product };
  }

  async updateLoanAccountOverrides({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: UpdateAccountOverridesDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;
    const actorId = user.sub;

    const { account, product } = await this.getAccountWithProduct(
      accountId,
      tenantId,
    );

    if (account.type !== AccountProductType.Loan) {
      this.throwClientError(
        `account ${accountId} is not a loan account`,
        'ULAV001',
        HttpStatus.BAD_REQUEST,
        { accountId, type: account.type },
      );
    }

    const [loanDetail] = await this.db
      .select()
      .from(LoanDetails)
      .where(
        and(
          eq(LoanDetails.accountId, accountId),
          eq(LoanDetails.tenantId, tenantId),
        ),
      );

    if (!loanDetail) {
      this.throwClientError(
        `loan details not found for account ${accountId}`,
        'ULAV002',
        HttpStatus.NOT_FOUND,
        { accountId },
      );
    }

    const nextOverrides = await this.resolveNextOverrides({
      existingOverrides: loanDetail.overrides,
      incoming: dto.overrides,
      allowedFields: product.overridableFields,
      detailRecord: loanDetail as Record<string, unknown>,
      productRecord: product as Record<string, unknown>,
      actorId,
      tenantId,
    });

    const [updated] = await this.db
      .update(LoanDetails)
      .set({ overrides: nextOverrides })
      .where(
        and(
          eq(LoanDetails.accountId, accountId),
          eq(LoanDetails.tenantId, tenantId),
        ),
      )
      .returning();

    return { message: 'Loan account product config overriden' };
  }

  async updateSavingsAccountOverrides({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: UpdateAccountOverridesDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;
    const actorId = user.sub;

    const { account, product } = await this.getAccountWithProduct(
      accountId,
      tenantId,
    );

    if (account.type !== AccountProductType.Savings) {
      this.throwClientError(
        `account ${accountId} is not a savings account`,
        'USAV001',
        HttpStatus.BAD_REQUEST,
        { accountId, type: account.type },
      );
    }

    const [savingsDetail] = await this.db
      .select()
      .from(SavingsDetails)
      .where(
        and(
          eq(SavingsDetails.accountId, accountId),
          eq(SavingsDetails.tenantId, tenantId),
        ),
      );

    if (!savingsDetail) {
      this.throwClientError(
        `savings details not found for account ${accountId}`,
        'USAV002',
        HttpStatus.NOT_FOUND,
        { accountId },
      );
    }

    const nextOverrides = await this.resolveNextOverrides({
      existingOverrides: savingsDetail.overrides,
      incoming: dto.overrides,
      allowedFields: product.overridableFields,
      detailRecord: savingsDetail as Record<string, unknown>,
      productRecord: product as Record<string, unknown>,
      actorId,
      tenantId,
    });

    const [updated] = await this.db
      .update(SavingsDetails)
      .set({ overrides: nextOverrides })
      .where(
        and(
          eq(SavingsDetails.accountId, accountId),
          eq(SavingsDetails.tenantId, tenantId),
        ),
      )
      .returning();

    return { message: 'Savings account product config overriden' };
  }
}
