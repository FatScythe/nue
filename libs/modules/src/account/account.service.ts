import { HttpStatus, Injectable } from '@nestjs/common';

import { and, count, eq, isNull } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';

import {
  ACCOUNT_PRODUCT_PROTECTED_FIELDS,
  AccountOverrideEntry,
  AccountProducts,
  AccountProductStatus,
  AccountProductType,
  Accounts,
  AccountStatus,
  AccountTenorUnit,
  ChargeCalculationType,
  ChargeTime,
  DbClient,
  DBTransaction,
  extractPgError,
  LoanDetails,
  LoanRepaymentFrequency,
  LoanStatus,
  MoratoriumType,
  PgErrorCode,
  RepaymentProcessingStrategy,
  SavingsDetails,
} from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';
import { Calculator, CoreException, isDefined } from '@libs/common';

import { GMiscService } from '../misc/misc.service';
import { GOfficeService } from '../office/office.service';

@Injectable()
export class GAccountService {
  constructor(
    private readonly calc: Calculator,
    private readonly gMiscService: GMiscService,
    private readonly gOfficeService: GOfficeService,
  ) {}

  // centralize CoreException construction with fixed layer/module metadata...
  private throwError({
    code,
    message,
    httpStatus = HttpStatus.BAD_REQUEST,
    details,
  }: {
    code: string;
    message: string;
    httpStatus?: HttpStatus;
    details?: Record<string, unknown>;
  }): never {
    throw new CoreException({
      code,
      message,
      layer: 'LIB',
      module: 'ACCOUNT',
      httpStatus,
      details,
    });
  }

  /**
  - Validates account existence, active status, restriction flags (PND/PNC),
  - and available balance prior to executing posting operations.
    *
  - @param options.account - The customer or internal account entity to validate
  - @param options.amountMinor - The posting transaction amount in minor units
  - @param options.entryType - The accounting direction ('debit' or 'credit')
  - @param options.overdraftLimitMinor - Approved overdraft limit in minor units (defaults to 0n)
    *
  - @throws {CoreException} ACC001 - Account is null or undefined
  - @throws {CoreException} ACC002 - Account status is not Active
  - @throws {CoreException} ACC003 - Direct transfers to loan accounts are not permitted
  - @throws {CoreException} ACC004 - Credit transaction requested on Post No Credit (PNC) account
  - @throws {CoreException} ACC005 - Debit transaction requested on Post No Debit (PND) account
  - @throws {CoreException} ACC006 - Insufficient available balance (bookBalance - lienAmount + overdraftLimit)
   */
  assertPostingAllowed({
    account,
    amountMinor,
    entryType,
    overdraftLimitMinor = 0n,
  }: {
    account?: Pick<
      typeof Accounts.$inferSelect,
      | 'status'
      | 'postNoCredit'
      | 'postNoDebit'
      | 'restrictionReason'
      | 'bookBalance'
      | 'lienAmount'
      | 'type'
    >;
    amountMinor: bigint;
    entryType: 'debit' | 'credit';
    overdraftLimitMinor?: bigint;
  }) {
    if (!account) {
      this.throwError({
        code: 'ACC001',
        message: 'invalid account',
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    if (account.status !== AccountStatus.Active) {
      this.throwError({
        code: 'ACC002',
        message: `account is not active. current status: ${account.status}`,
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { status: account.status },
      });
    }

    if (account.type === AccountProductType.Loan) {
      this.throwError({
        code: 'ACC003',
        message:
          'direct transfers to loan accounts are not permitted; use the loan repayment channel',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (entryType === 'credit' && account.postNoCredit) {
      this.throwError({
        code: 'ACC004',
        message: `account is restricted for credit transactions (PNC). reason: ${account.restrictionReason || 'none specified'}`,
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { restrictionReason: account.restrictionReason },
      });
    }

    if (entryType === 'debit' && account.postNoDebit) {
      this.throwError({
        code: 'ACC005',
        message: `account is restricted for debit transactions (PND). reason: ${account.restrictionReason || 'none specified'}`,
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { restrictionReason: account.restrictionReason },
      });
    }

    if (entryType === 'debit') {
      const availableBalance = this.calc.add(
        this.calc.subtract(account.bookBalance, account.lienAmount),
        overdraftLimitMinor,
      );

      if (this.calc.isLessThan(BigInt(availableBalance), amountMinor)) {
        this.throwError({
          code: 'ACC006',
          message:
            'insufficient available funds taking into consideration active liens and overdraft limits',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { availableBalance, requestedAmount: amountMinor },
        });
      }
    }
  }

  /**
  - Generates a unique 10-digit account number for a tenant and office, retrying on collisions.
   *
- @throws {CoreException} GAN001 - Unable to generate a unique account number within allowed attempts
   */
  async generateAccountNumber(
    tenantId: number,
    officeId: number,
    tx: DBTransaction,
    maxAttempts: number = 3,
  ): Promise<string> {
    let attempts = 0;
    let accountNumber = '';
    let isUnique = false;

    while (attempts < maxAttempts && !isUnique) {
      // get count (current count + attempts to offset if a collision is found)...
      const result = await tx
        .select({ count: count() })
        .from(Accounts)
        .where(
          and(eq(Accounts.tenantId, tenantId), eq(Accounts.officeId, officeId)),
        );

      const nextSequence = Number(result[0].count) + 1 + attempts;

      // format to 10 digits...
      const branchPrefix = officeId.toString().padStart(3, '0').slice(-3);
      const sequence = nextSequence.toString().padStart(7, '0').slice(-7);
      accountNumber = `${branchPrefix}${sequence}`;

      //  check if this specific account number exists...
      const [existing] = await tx
        .select({ id: Accounts.id })
        .from(Accounts)
        .where(and(eq(Accounts.accountNumber, accountNumber)));

      if (!existing?.id) {
        isUnique = true;
      } else {
        attempts++;
      }
    }

    if (!isUnique) {
      this.throwError({
        message:
          'unable to generate unique account number, please try again later',
        code: 'GAN001',
        httpStatus: HttpStatus.CONFLICT,
      });
    }

    return accountNumber;
  }

  /**
  - Resolves savings or loan details for an account, applying superseding
  - configuration between account/detail records, allowed product overrides,
  - and the underlying product template.
  - Accepts optional pre-fetched account, product, details, and transaction to avoid extra DB calls.
   *
- @throws {CoreException} RADC001 - Account not found for the given accountId and tenantId
   */
  async resolveAccountDetailsWithConfig(params: {
    accountId: string;
    tenantId: number;
    officeId: number | null;
    account?: Pick<
      typeof Accounts.$inferSelect,
      | 'id'
      | 'productId'
      | 'lienAmount'
      | 'bookBalance'
      | 'status'
      | 'type'
      | 'tenantId'
      | 'officeId'
    > &
      Partial<typeof Accounts.$inferSelect>;
    product?: typeof AccountProducts.$inferSelect | null;
    accountDetails?:
      | typeof LoanDetails.$inferSelect
      | typeof SavingsDetails.$inferSelect
      | null;
    tx: DbClient;
  }) {
    const { accountId, tenantId, officeId, tx } = params;
    const dbClient = tx as unknown as NodePgDatabase<typeof schema>;

    const protectedFields = new Set(ACCOUNT_PRODUCT_PROTECTED_FIELDS);

    const resolveOverride = (
      overrides: unknown,
      allowedFields: readonly string[] | null | undefined,
      field: string,
    ): { found: boolean; value: unknown } => {
      if (protectedFields.has(field) || !Array.isArray(overrides)) {
        return { found: false, value: undefined };
      }

      const isAllowed =
        Array.isArray(allowedFields) &&
        (allowedFields.includes('*') || allowedFields.includes(field));

      if (!isAllowed) {
        return { found: false, value: undefined };
      }

      const entry = overrides.find(
        (item): item is { field: string; value: unknown } =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as { field?: unknown }).field === 'string' &&
          (item as { field: string }).field === field,
      );

      return entry
        ? { found: true, value: entry.value }
        : { found: false, value: undefined };
    };

    // fetch account if not provided...
    const resolvedAccount =
      params.account ??
      (await dbClient.query.Accounts.findFirst({
        where: and(
          eq(Accounts.id, accountId),
          eq(Accounts.tenantId, tenantId),
          isNull(Accounts.deletedAt),
        ),
      }));

    if (!resolvedAccount) {
      this.throwError({
        code: 'RADC001',
        message: 'invalid account',
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    if (isDefined<number>(officeId) && resolvedAccount.officeId !== officeId) {
      this.throwError({
        code: 'OFFICE_ACCESS_DENIED',
        message: 'account does not belong to the specified office',
        httpStatus: HttpStatus.FORBIDDEN,
      });
    }

    // fetch product if not explicitly passed and productId exists...
    const product =
      params.product !== undefined
        ? params.product
        : resolvedAccount.productId
          ? await dbClient.query.AccountProducts.findFirst({
              where: and(
                eq(schema.AccountProducts.id, resolvedAccount.productId),
                eq(schema.AccountProducts.tenantId, tenantId),
              ),
            })
          : null;

    const allowedFields = product?.overridableFields;

    let loanDetails: typeof schema.LoanDetails.$inferSelect | null = null;
    let savingsDetails: typeof SavingsDetails.$inferSelect | null = null;

    // conditionally fetch and resolve loan details if account is of type 'Loan'...
    if (resolvedAccount.type === AccountProductType.Loan) {
      const rawLoan =
        (params.accountDetails as
          | (Partial<typeof schema.LoanDetails.$inferSelect> &
              Pick<typeof schema.LoanDetails.$inferSelect, 'accountId'>)
          | null
          | undefined) ??
        (await dbClient.query.LoanDetails.findFirst({
          where: and(
            eq(LoanDetails.accountId, resolvedAccount.id),
            eq(LoanDetails.tenantId, tenantId),
          ),
        }));

      if (rawLoan) {
        const {
          moratoriumPeriod,
          moratoriumType,
          repaymentFrequency,
          repaymentStartDate,
          status,
          tenor,
          closedAt,
          disbursedAt,
          repaymentProcessingStrategy,
        } = rawLoan;

        // resolve tenor and tenorUnit (clamping against product minTenor/maxTenor when defined)...
        const tenorUnitOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'tenorUnit',
        );
        const tenorUnit = tenorUnitOverride.found
          ? String(tenorUnitOverride.value)
          : (product?.tenorUnit ?? AccountTenorUnit.Months);

        const tenorOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'tenor',
        );
        let resolvedTenor = tenorOverride.found
          ? Number(tenorOverride.value)
          : (tenor ?? product?.maxTenor ?? product?.minTenor ?? 0);

        if (
          product?.minTenor !== null &&
          product?.minTenor !== undefined &&
          resolvedTenor < product.minTenor
        ) {
          resolvedTenor = product.minTenor;
        }
        if (
          product?.maxTenor !== null &&
          product?.maxTenor !== undefined &&
          resolvedTenor > product.maxTenor
        ) {
          resolvedTenor = product.maxTenor;
        }

        // resolve interestRate (allowed override > detail > product defaultRate)...
        const rateOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'interestRate',
        );

        const effectiveRate = rateOverride.found
          ? (rateOverride.value as string | number)
          : (rawLoan.interestRate ?? product?.defaultRate ?? '0.00');

        // resolve remaining loan configurations with override > detail > product fallback...
        const morPeriodOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'moratoriumPeriod',
        );
        const effectiveMoratoriumPeriod = morPeriodOverride.found
          ? Number(morPeriodOverride.value)
          : (moratoriumPeriod ?? product?.moratoriumPeriod ?? 0);

        const morTypeOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'moratoriumType',
        );
        const effectiveMoratoriumType = morTypeOverride.found
          ? (morTypeOverride.value as MoratoriumType)
          : (moratoriumType ?? product?.moratoriumType ?? MoratoriumType.None);

        const repFreqOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'repaymentFrequency',
        );
        const effectiveRepaymentFrequency = repFreqOverride.found
          ? (repFreqOverride.value as LoanRepaymentFrequency)
          : (repaymentFrequency ??
            product?.repaymentFrequency ??
            LoanRepaymentFrequency.Monthly);

        const repStrategyOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'repaymentProcessingStrategy',
        );
        const effectiveRepaymentStrategy = repStrategyOverride.found
          ? (repStrategyOverride.value as RepaymentProcessingStrategy)
          : (repaymentProcessingStrategy ??
            product?.repaymentProcessingStrategy ??
            RepaymentProcessingStrategy.PCI);

        const chargeValOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'chargeValue',
        );
        const effectiveChargeValue = chargeValOverride.found
          ? String(chargeValOverride.value ?? '0')
          : (rawLoan.chargeValue ?? product?.chargeValue ?? '0');

        const chargeCalcOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'chargeCalculationType',
        );
        const effectiveChargeCalculationType = chargeCalcOverride.found
          ? (chargeCalcOverride.value as ChargeCalculationType)
          : (rawLoan.chargeCalculationType ??
            product?.chargeCalculationType ??
            ChargeCalculationType.Fixed);

        const chargeTimeOverride = resolveOverride(
          rawLoan.overrides,
          allowedFields,
          'chargeTime',
        );
        const effectiveChargeTime = chargeTimeOverride.found
          ? (chargeTimeOverride.value as ChargeTime)
          : (rawLoan.chargeTime ?? product?.chargeTime ?? ChargeTime.Upfront);

        loanDetails = {
          ...(rawLoan as typeof schema.LoanDetails.$inferSelect),
          accountId: rawLoan.accountId ?? resolvedAccount.id,
          tenantId: rawLoan.tenantId ?? tenantId,
          moratoriumPeriod: effectiveMoratoriumPeriod,
          moratoriumType: effectiveMoratoriumType,
          repaymentFrequency: effectiveRepaymentFrequency,
          repaymentStartDate: repaymentStartDate!,
          repaymentProcessingStrategy: effectiveRepaymentStrategy,
          status: status ?? LoanStatus.Active,
          tenor: resolvedTenor,
          principalAmount: BigInt(rawLoan.principalAmount ?? 0n),
          outstandingBalance: BigInt(rawLoan.outstandingBalance ?? 0n),
          chargeValue: String(effectiveChargeValue),
          chargeCalculationType: effectiveChargeCalculationType,
          chargeTime: effectiveChargeTime,
          interestRate: String(effectiveRate),
          closedAt: closedAt ?? null,
          disbursedAt: disbursedAt ?? null,
          ...(tenorUnit !== undefined && {}),
        };
      }
    }

    // conditionally fetch and resolve savings details if account is of type 'Savings'...
    if (resolvedAccount.type === AccountProductType.Savings) {
      const rawSavings =
        (params.accountDetails as
          | (Partial<typeof SavingsDetails.$inferSelect> &
              Pick<typeof SavingsDetails.$inferSelect, 'accountId'>)
          | null
          | undefined) ??
        (await dbClient.query.SavingsDetails.findFirst({
          where: and(
            eq(SavingsDetails.accountId, resolvedAccount.id),
            eq(SavingsDetails.tenantId, tenantId),
          ),
        }));

      if (rawSavings) {
        const toBigIntOrNull = (val: unknown): bigint | null => {
          if (val === null || val === undefined || val === '') return null;
          if (typeof val === 'bigint') return val;
          return BigInt(val as number | string);
        };

        const toDateOrNull = (val: unknown): Date | null => {
          if (!val) return null;
          if (val instanceof Date) return val;
          const parsed = new Date(val as string | number);
          return Number.isNaN(parsed.getTime()) ? null : parsed;
        };

        const feeGlOverride = resolveOverride(
          rawSavings.overrides,
          allowedFields,
          'feeIncomeGlAccountId',
        );
        const effectiveFeeGlId = feeGlOverride.found
          ? ((feeGlOverride.value as string | null) ?? null)
          : (rawSavings.feeIncomeGlAccountId ??
            product?.feeIncomeGlAccountId ??
            null);

        const targetAmtOverride = resolveOverride(
          rawSavings.overrides,
          allowedFields,
          'targetAmount',
        );
        const effectiveTargetAmount = targetAmtOverride.found
          ? toBigIntOrNull(targetAmtOverride.value)
          : toBigIntOrNull(rawSavings.targetAmount);

        const targetDateOverride = resolveOverride(
          rawSavings.overrides,
          allowedFields,
          'targetDate',
        );
        const effectiveTargetDate = targetDateOverride.found
          ? toDateOrNull(targetDateOverride.value)
          : toDateOrNull(rawSavings.targetDate);

        const lockPeriodEndOverride = resolveOverride(
          rawSavings.overrides,
          allowedFields,
          'lockPeriodEnd',
        );
        const effectiveLockPeriodEnd = lockPeriodEndOverride.found
          ? toDateOrNull(lockPeriodEndOverride.value)
          : toDateOrNull(rawSavings.lockPeriodEnd);

        const withdrawalCountOverride = resolveOverride(
          rawSavings.overrides,
          allowedFields,
          'withdrawalCountThisMonth',
        );
        const effectiveWithdrawalCount = withdrawalCountOverride.found
          ? Number(withdrawalCountOverride.value ?? 0)
          : Number(rawSavings.withdrawalCountThisMonth ?? 0);

        const minBalanceOverride = resolveOverride(
          rawSavings.overrides,
          allowedFields,
          'minBalance',
        );
        const effectiveMinBalance = minBalanceOverride.found
          ? (toBigIntOrNull(minBalanceOverride.value) ?? 0n)
          : BigInt(product?.minBalance ?? 0n);

        savingsDetails = {
          ...(rawSavings as typeof SavingsDetails.$inferSelect),
          accountId: rawSavings.accountId ?? resolvedAccount.id,
          tenantId: rawSavings.tenantId ?? tenantId,
          feeIncomeGlAccountId: effectiveFeeGlId,
          targetAmount: effectiveTargetAmount,
          targetDate: effectiveTargetDate,
          lockPeriodEnd: effectiveLockPeriodEnd,
          withdrawalCountThisMonth: effectiveWithdrawalCount,
          minBalance: effectiveMinBalance,
        } as typeof SavingsDetails.$inferSelect;
      }
    }

    return {
      account: resolvedAccount,
      product,
      loanDetails,
      savingsDetails,
    };
  }

  /**
- Resolves available balance using book/lien balances, overrides, and product overdraft config.
   */
  async resolveAvailableBalance(params: {
    account: Partial<typeof Accounts.$inferSelect> &
      Pick<typeof Accounts.$inferSelect, 'bookBalance' | 'lienAmount'> & {
        id?: string;
        type?: AccountProductType | string;
        productId?: string | null;
        tenantId?: number;
      };
    product?: Partial<typeof schema.AccountProducts.$inferSelect> | null;
    accountDetails?:
      | (Partial<typeof SavingsDetails.$inferSelect> & {
          overrides?: AccountOverrideEntry[] | null;
        })
      | (Partial<typeof schema.LoanDetails.$inferSelect> & {
          overrides?: AccountOverrideEntry[] | null;
        })
      | null;
    tx: DbClient;
  }): Promise<bigint> {
    const { account, tx } = params;
    const dbClient = tx as unknown as NodePgDatabase<typeof schema>;

    let overdraftLimit = 0n;

    // overdraft applies to savings accounts when enabled by product/override config...
    if (account.type === AccountProductType.Savings) {
      let resolvedProduct = params.product;
      if (
        resolvedProduct === undefined &&
        account.productId &&
        account.tenantId
      ) {
        resolvedProduct = await dbClient.query.AccountProducts.findFirst({
          where: and(
            eq(schema.AccountProducts.id, account.productId),
            eq(schema.AccountProducts.tenantId, account.tenantId),
          ),
        });
      }

      let resolvedDetails = params.accountDetails;
      if (resolvedDetails === undefined && account.id && account.tenantId) {
        resolvedDetails = await dbClient.query.SavingsDetails.findFirst({
          where: and(
            eq(SavingsDetails.accountId, account.id),
            eq(SavingsDetails.tenantId, account.tenantId),
          ),
        });
      }

      const overrideMap = new Map<string, unknown>(
        Array.isArray(resolvedDetails?.overrides)
          ? resolvedDetails.overrides.map((entry: any) => [
              entry.field,
              entry.value,
            ])
          : [],
      );

      const allowOverdraft =
        (overrideMap.get('allowOverdraft') as boolean | undefined) ??
        resolvedProduct?.allowOverdraft ??
        false;

      if (allowOverdraft) {
        const rawOverdraftLimit =
          (overrideMap.get('overdraftLimit') as
            bigint | number | string | undefined) ??
          resolvedProduct?.overdraftLimit ??
          0n;

        overdraftLimit = BigInt(rawOverdraftLimit);
      }
    }

    // calculate available balance: (bookBalance - lienAmount) + overdraftLimit....
    return BigInt(
      this.calc.add(
        this.calc.subtract(account.bookBalance, account.lienAmount),
        overdraftLimit,
      ),
    );
  }

  /**
- Validates loan product limits (amount/tenor), processing charge caps,
- calculation types, GL account requirements, and net disbursement thresholds.
   *
- @throws {CoreException} VLPC001 - Principal amount below product minimum limit
- @throws {CoreException} VLPC002 - Principal amount exceeds product maximum limit
- @throws {CoreException} VLPC003 - Tenor below product minimum limit
- @throws {CoreException} VLPC004 - Tenor exceeds product maximum limit
- @throws {CoreException} VLC000 - Missing fee GL when charge is configured
- @throws {CoreException} VLC001 - Charge percentage outside 0% to 100%
- @throws {CoreException} VLC002 - Processing fee >= principal amount
- @throws {CoreException} VLC003 - Processing fee > 10% of principal amount
- @throws {CoreException} VLC004 - Upfront fee leaves net disbursement <= 0
   */
  validateLoanAccountParameters({
    principalAmountMajor,
    tenor,
    chargeValue,
    chargeCalculationType,
    chargeTime,
    feeGlCodeOrId,
    productMinAmount,
    productMaxAmount,
    productMinTenor,
    productMaxTenor,
  }: {
    principalAmountMajor: string;
    tenor: number;
    chargeValue?: string;
    chargeCalculationType?: ChargeCalculationType;
    chargeTime?: ChargeTime;
    feeGlCodeOrId?: string | null;
    productMinAmount?: bigint | null;
    productMaxAmount?: bigint | null;
    productMinTenor?: number | null;
    productMaxTenor?: number | null;
  }) {
    const principalMinor = this.calc.toMinor(principalAmountMajor);

    // 1. validate principal amount against product min/max constraints...
    if (
      productMinAmount !== null &&
      productMinAmount !== undefined &&
      principalMinor < BigInt(productMinAmount)
    ) {
      this.throwError({
        message: `principal amount is below the product minimum limit of ${this.calc.toMajor(productMinAmount)}`,
        code: 'VLPC001',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (
      productMaxAmount !== null &&
      productMaxAmount !== undefined &&
      principalMinor > BigInt(productMaxAmount)
    ) {
      this.throwError({
        message: `principal amount exceeds the product maximum limit of ${this.calc.toMajor(productMaxAmount)}`,
        code: 'VLPC002',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    // 2. validate tenor against product min/max constraints...
    if (
      productMinTenor !== null &&
      productMinTenor !== undefined &&
      tenor < productMinTenor
    ) {
      this.throwError({
        message: `loan tenor is below the product minimum limit of ${productMinTenor} periods`,
        code: 'VLPC003',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (
      productMaxTenor !== null &&
      productMaxTenor !== undefined &&
      tenor > productMaxTenor
    ) {
      this.throwError({
        message: `loan tenor exceeds the product maximum limit of ${productMaxTenor} periods`,
        code: 'VLPC004',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    // 3. skip charge validation if no charge value is provided or charge is 0...
    if (!chargeValue || !this.calc.isGreaterThan(chargeValue, '0')) {
      return;
    }

    const chargeType = chargeCalculationType ?? ChargeCalculationType.Fixed;
    const time = chargeTime ?? ChargeTime.Upfront;

    // require feeGlCode or existing feeIncomeGlAccountId whenever a non-zero charge is configured...
    if (!feeGlCodeOrId) {
      this.throwError({
        message: 'feeGlCode is required when a processing charge is specified',
        code: 'VLC000',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    // compute the evaluated fee amount in major currency units based on calculation type...
    let evaluatedFeeAmount: string;

    if (chargeType === ChargeCalculationType.Percentage) {
      // validate percentage rate bounds (0% to 100%)
      if (!this.calc.isWithinRange(chargeValue, '0', '100')) {
        this.throwError({
          message: 'charge percentage rate must be between 0% and 100%',
          code: 'VLC001',
          httpStatus: HttpStatus.BAD_REQUEST,
        });
      }

      // evaluatedFee = principalAmount * (chargeValue / 100)...
      const feeDecimalRate = this.calc.divide(chargeValue, '100');
      evaluatedFeeAmount = this.calc.multiply(
        principalAmountMajor,
        feeDecimalRate,
      );
    } else {
      // Fixed amount in major currency
      evaluatedFeeAmount = chargeValue;
    }

    // ensure total fee is strictly less than principal...
    if (
      this.calc.isGreaterThanOrEqual(evaluatedFeeAmount, principalAmountMajor)
    ) {
      this.throwError({
        message:
          'processing fee cannot be equal to or exceed the loan principal amount',
        code: 'VLC002',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    // cap fee at a maximum percentage limit (e.g., 10% of principal)...
    const MAX_FEE_PERCENTAGE = '0.1'; // 10%
    const maxAllowedFee = this.calc.multiply(
      principalAmountMajor,
      MAX_FEE_PERCENTAGE,
    );

    if (this.calc.isGreaterThan(evaluatedFeeAmount, maxAllowedFee)) {
      this.throwError({
        message:
          'processing fee cannot exceed 10% of the loan principal amount',
        code: 'VLC003',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    // chargeTime specific guards...
    if (time === ChargeTime.Upfront) {
      // verify net disbursement amount (principal - upfront fee) remains positive
      const netDisbursement = this.calc.subtract(
        principalAmountMajor,
        evaluatedFeeAmount,
      );

      if (this.calc.isLessThanOrEqual(netDisbursement, '0')) {
        this.throwError({
          message:
            'upfront fee reduces net disbursement proceeds to zero or below',
          code: 'VLC004',
          httpStatus: HttpStatus.BAD_REQUEST,
        });
      }
    }
  }

  /**
   * general service layer helper to strictly handle account and details record creation...
   */
  async createAccountRecord(
    data: {
      tenantId: number;
      customerId: string;
      accountName: string;
      officeId: number | null;
      userId: string;
      userOfficeId: number | null;
      productId: string;
      productType: AccountProductType;
      status?: AccountStatus;
      createdAt?: Date;
      externalId?: string;
      pnd?: boolean;
      pnc?: boolean;
      isProductChecked?: boolean;
      openingBalanceMajor?: string;
      openingCashGlId?: string | null;
      product?: typeof AccountProducts.$inferSelect;
      savingsDetailsInput?: Omit<
        typeof SavingsDetails.$inferInsert,
        'accountId' | 'tenantId'
      >;
      loanDetailsInput?: Omit<
        typeof LoanDetails.$inferInsert,
        'accountId' | 'tenantId'
      >;
    },
    db: DBTransaction,
  ) {
    const dbClient = db;

    const resolvedOfficeId = await this.gOfficeService.resolveOfficeId(
      {
        tenantId: data.tenantId,
        requestedOfficeId: data.officeId,
        userId: data.userId,
        userOfficeId: data.userOfficeId,
      },
      dbClient,
      false,
    );

    if (!isDefined<number>(resolvedOfficeId)) {
      this.throwError({
        message: 'invalid office identifier',
        code: 'INVALID_OFFICE_ID',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { officeId: data.officeId },
      });
    }

    // generate the deterministic account number...
    const accountNumber = await this.generateAccountNumber(
      data.tenantId,
      resolvedOfficeId,
      dbClient,
    );

    // resolve product if not already provided...
    let accountProduct = data?.product || null;

    const shouldCheckProduct =
      !data.isProductChecked || data.productType === AccountProductType.Loan;

    if (!accountProduct && shouldCheckProduct) {
      [accountProduct] = await dbClient
        .select()
        .from(AccountProducts)
        .where(
          and(
            eq(AccountProducts.id, data.productId),
            eq(AccountProducts.tenantId, data.tenantId),
          ),
        );

      if (!accountProduct) {
        this.throwError({
          message: 'invalid account product id',
          code: 'INVALID_ACCOUNT_PRODUCT',
          details: { productId: data.productId },
        });
      }

      if (accountProduct.type !== data.productType) {
        this.throwError({
          message: 'invalid account product type',
          code: 'INVALID_ACCOUNT_PRODUCT_TYPE',
          details: { productId: data.productId, type: accountProduct.type },
        });
      }

      if (accountProduct.status !== AccountProductStatus.Active) {
        this.throwError({
          message: 'invalid account product status',
          code: 'INVALID_ACCOUNT_PRODUCT_STATUS',
          details: {
            productId: data.productId,
            status: accountProduct.status,
          },
        });
      }
    }

    const balanceMinor = this.calc.toMinor(data.openingBalanceMajor || 0);
    const hasOpeningBalance = this.calc.isGreaterThan(balanceMinor, 0n);

    if (hasOpeningBalance && !data.openingCashGlId) {
      this.throwError({
        message: 'invalid opening balance cash gl',
        code: 'INVALID_OPENING_BALANCE_GL_CODE',
      });
    }

    const createdAt = data.createdAt || new Date();

    let account: typeof Accounts.$inferInsert | undefined;

    try {
      // insert into db via repository layer...
      [account] = await dbClient
        .insert(Accounts)
        .values({
          id: uuidv7(),
          tenantId: data.tenantId,
          productId: data.productId,
          type: data.productType,
          customerId: data.customerId,
          accountName: data.accountName,
          accountNumber,
          officeId: resolvedOfficeId,
          lienAmount: BigInt('0'),
          postNoCredit: data.pnc || false,
          postNoDebit: data.pnd || false,
          bookBalance: 0n,
          status: data.status || AccountStatus.Pending,
          approvedBy: data.userId,
          createdBy: data.userId,
          activationDate:
            data.status === AccountStatus.Active ? createdAt : null,
          createdAt,
          reference: data.externalId || null,
        })
        .returning();
    } catch (error) {
      if (error instanceof CoreException) {
        throw error;
      }

      const { pgCode, pgConstraint, pgDetail, pgColumn } =
        extractPgError(error);

      if (pgCode === PgErrorCode.UniqueViolation) {
        if (
          pgConstraint?.includes('account_number') ||
          pgDetail?.includes('account_number')
        ) {
          this.throwError({
            code: 'ACC_DUPLICATE_NUMBER',
            message: 'an account with this account number already exists',
            httpStatus: HttpStatus.CONFLICT,
            details: {
              pgConstraint,
              pgDetail,
              accountNumber,
            },
          });
        }

        if (
          pgConstraint?.includes('reference') ||
          pgDetail?.includes('reference')
        ) {
          this.throwError({
            code: 'ACC_DUPLICATE_EXTERNALID',
            message: 'an account with this external ID already exists',
            httpStatus: HttpStatus.CONFLICT,
            details: {
              pgConstraint,
              pgDetail,
              ...(data?.externalId !== undefined && {
                externalId: data?.externalId,
              }),
            },
          });
        }

        this.throwError({
          code: 'ACC_DUPLICATE_RECORD',
          message: 'duplicate account record violates unique constraint',
          httpStatus: HttpStatus.CONFLICT,
          details: { pgCode, pgConstraint, pgDetail },
        });
      }

      if (pgCode === PgErrorCode.ForeignKeyViolation) {
        this.throwError({
          code: 'ACC_INVALID_REFERENCE',
          message:
            'referenced customer, product, office, or user does not exist',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { pgCode, pgConstraint, pgDetail },
        });
      }

      if (pgCode === PgErrorCode.NotNullViolation) {
        this.throwError({
          code: 'ACC_MISSING_REQUIRED_FIELD',
          message: 'missing required account field',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { pgCode, pgConstraint, pgDetail },
        });
      }

      this.throwError({
        code: 'ACC_PERSISTENCE_ERROR',
        message: 'failed to persist account changes',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
        details: { pgCode, pgConstraint, pgDetail },
      });
    }

    if (!account) {
      this.throwError({
        message: 'failed to create account record',
        code: 'INTERNAL_SERVER_ERROR',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      });
    }

    // create savings or loan details BEFORE any ledger posting...
    let createdSavingsDetails: typeof SavingsDetails.$inferSelect | null = null;
    let createdLoanDetails: typeof LoanDetails.$inferSelect | null = null;

    if (
      data.productType === AccountProductType.Savings &&
      data.savingsDetailsInput
    ) {
      [createdSavingsDetails] = await dbClient
        .insert(SavingsDetails)
        .values({
          accountId: account.id,
          tenantId: data.tenantId,
          targetAmount: data.savingsDetailsInput.targetAmount ?? null,
          targetDate: data.savingsDetailsInput.targetDate ?? null,
          lockPeriodEnd: data.savingsDetailsInput.lockPeriodEnd ?? null,
          withdrawalCountThisMonth:
            data.savingsDetailsInput.withdrawalCountThisMonth ?? 0,
          ...(data.savingsDetailsInput.feeIncomeGlAccountId !== undefined && {
            feeIncomeGlAccountId: data.savingsDetailsInput.feeIncomeGlAccountId,
          }),
        })
        .returning();
    }

    if (data.productType === AccountProductType.Loan && data.loanDetailsInput) {
      [createdLoanDetails] = await dbClient
        .insert(LoanDetails)
        .values({
          ...data.loanDetailsInput,
          accountId: account.id,
          tenantId: data.tenantId,
        })
        .returning();
    }

    return {
      account,
      accountNumber: account.accountNumber,
      savingsDetails: createdSavingsDetails,
      loanDetails: createdLoanDetails,
      accountProduct: accountProduct!,
      hasOpeningBalance,
      openingBalanceMajor: data.openingBalanceMajor,
      openingCashGlId: data.openingCashGlId,
      openingBalanceReference: `OPEN_BAL_${data?.externalId || account.accountNumber}`,
      transactionDate: createdAt,
    };
  }

  /**
   * Validates account update fields and applies updates inside a transaction or DB client.
   */
  async applyAccountUpdate(
    params: {
      account: typeof Accounts.$inferSelect;
      patch:
        | {
            accountName?: string;
            postNoDebit?: boolean;
            postNoCredit?: boolean;
            restrictionReason?: string | null;
            reference?: string | null;
            status?: never;
            activationDate?: never;
            approvedBy?: never;
          }
        | {
            accountName?: never;
            postNoDebit?: never;
            postNoCredit?: never;
            restrictionReason?: never;
            reference?: never;
            status?: AccountStatus;
            activationDate?: Date;
            approvedBy: string;
          };
    },
    db: DbClient,
  ) {
    const { account, patch } = params;
    const now = new Date();

    const nextPostNoDebit = patch?.postNoDebit ?? account.postNoDebit;
    const nextPostNoCredit = patch?.postNoCredit ?? account.postNoCredit;

    let nextRestrictionReason =
      patch.restrictionReason !== undefined
        ? patch.restrictionReason
        : account.restrictionReason;

    if (
      !nextPostNoDebit &&
      !nextPostNoCredit &&
      patch.restrictionReason === undefined
    ) {
      nextRestrictionReason = null;
    }

    const nextStatus = patch.status ?? account.status;
    const activationDate =
      nextStatus === AccountStatus.Active
        ? (patch?.activationDate ?? now)
        : account.activationDate;

    let updatedAccount: typeof Accounts.$inferSelect | undefined;

    try {
      [updatedAccount] = await db
        .update(Accounts)
        .set({
          ...(patch.accountName !== undefined && {
            accountName: patch.accountName,
          }),
          ...(patch.status !== undefined && { status: patch.status }),
          ...(patch.postNoDebit !== undefined && {
            postNoDebit: patch.postNoDebit,
          }),
          ...(patch.postNoCredit !== undefined && {
            postNoCredit: patch.postNoCredit,
          }),
          ...(patch.reference !== undefined && { reference: patch.reference }),
          restrictionReason: nextRestrictionReason,
          activationDate,
          ...(nextStatus === AccountStatus.Active &&
            patch.approvedBy && { approvedBy: patch.approvedBy }),
          updatedAt: now,
        })
        .where(
          and(
            eq(Accounts.id, account.id),
            eq(Accounts.tenantId, account.tenantId),
            isNull(Accounts.deletedAt),
          ),
        )
        .returning();
    } catch (error) {
      if (error instanceof CoreException) {
        throw error;
      }

      const { pgCode, pgConstraint, pgDetail, pgColumn } =
        extractPgError(error);

      if (pgCode === PgErrorCode.UniqueViolation) {
        if (
          pgConstraint?.includes('reference') ||
          pgDetail?.includes('reference')
        ) {
          this.throwError({
            code: 'ACC_DUPLICATE_EXTERNALID',
            message: 'an account with this external Id already exists',
            httpStatus: HttpStatus.CONFLICT,
            details: {
              pgConstraint,
              pgDetail,
              ...(params?.patch?.reference !== undefined && {
                externalId: params?.patch?.reference,
              }),
            },
          });
        }

        this.throwError({
          code: 'ACC_DUPLICATE_RECORD',
          message: 'duplicate account record violates unique constraint',
          httpStatus: HttpStatus.CONFLICT,
          details: {
            pgConstraint,
            pgDetail,
            dbPayload: { ...(params?.patch || {}) },
          },
        });
      }

      if (pgCode === PgErrorCode.ForeignKeyViolation) {
        this.throwError({
          code: 'ACC_INVALID_REFERENCE',
          message:
            'referenced customer, product, office, or user does not exist',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: {
            pgCode,
            pgConstraint,
            pgDetail,
            dbPayload: { ...(params?.patch || {}) },
          },
        });
      }

      if (pgCode === PgErrorCode.NotNullViolation) {
        this.throwError({
          code: 'ACC_MISSING_REQUIRED_FIELD',
          message: 'missing required account field',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: {
            pgCode,
            pgConstraint,
            pgDetail,
            dbPayload: { ...(params?.patch || {}) },
          },
        });
      }

      this.throwError({
        code: 'ACC_PERSISTENCE_ERROR',
        message: 'failed to persist account changes',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
        details: {
          pgCode,
          pgConstraint,
          pgDetail,
          dbPayload: { ...(params?.patch || {}) },
        },
      });
    }

    if (!updatedAccount) {
      this.throwError({
        code: 'AAU001',
        message: 'failed to update account record',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      });
    }

    return updatedAccount;
  }

  /**
   * Upserts metadata entries on an account by delegating to GMiscService.upsertLoopEntry.
   */
  async updateAccountMetadata(
    params: {
      accountId: string;
      tenantId: number;
      officeId: number | null;
      name: string;
      value: unknown;
      extraPayload?: Record<string, unknown>;
    },
    tx: DbClient,
  ) {
    const updatedAccountMeta = await this.gMiscService.upsertLoopEntry(
      {
        name: params.name,
        recordId: params.accountId,
        target: 'customers',
        isKyc: false,
        tenantId: params.tenantId,
        value: params.value,
        officeId: params.officeId,
      },
      tx,
    );

    return updatedAccountMeta;
  }

  calculateRepaymentNextDate(
    date: moment.Moment,
    frequency: LoanRepaymentFrequency,
  ): moment.Moment {
    const nextDate = date.clone();
    switch (frequency) {
      case LoanRepaymentFrequency.Weekly:
        return nextDate.add(1, 'week');
      case LoanRepaymentFrequency.BiWeekly:
        return nextDate.add(2, 'weeks');
      case LoanRepaymentFrequency.Monthly:
        return nextDate.add(1, 'month');
      case LoanRepaymentFrequency.Quarterly:
        return nextDate.add(3, 'months');
      case LoanRepaymentFrequency.Yearly:
        return nextDate.add(1, 'year');
      default:
        return nextDate.add(1, 'month');
    }
  }
}
