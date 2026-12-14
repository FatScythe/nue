import { HttpStatus, Injectable } from '@nestjs/common';

import type { ApiReqUser } from '@lib/common/src/types';
// ext-libs...
import { plainToInstance } from 'class-transformer';
import { and, desc, eq, inArray, isNull, like } from 'drizzle-orm';
import moment from 'moment';

import {
  AccountProductStatus,
  AccountProductType,
  AccountRepository,
  AccountStatus,
  ChargeCalculationType,
  ChargeTime,
  CustomerRepository,
  CustomerStatus,
  GeneralLedgerRepository,
  GlStatus,
  LoanStatus,
  MoratoriumType,
  RepaymentProcessingStrategy,
} from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';
import {
  AccountProducts,
  Accounts,
  Customers,
  GeneralLedgers,
  LoanDetails,
  SavingsDetails,
} from '@libs/database/drizzle/schemas';
// libs...
import {
  calculatePaginationMeta,
  Calculator,
  DATE_FORMAT,
  isDefined,
  isNumber,
} from '@libs/common';
import {
  CreateLoanAccountDto,
  CreateSavingsAccountDto,
  PlaceAccountRestrictionDto,
} from '@libs/common/dto';
import { GAccountService } from '@libs/modules';

import { AccountingService } from '../accounting/accounting.service';
import { GenericRespDto } from '../common/dto';
import { ApiErrorCode } from '../common/enums';
import { ApiException } from '../common/exception';
import {
  AccountItemRespDto,
  ActivateAccountDto,
  ActivateAccountRespDto,
  CreateLoanAcctRespDto,
  CreateSavingsAcctRespDto,
  GetAccountsQueryDto,
  PaginatedAccountsRespDto,
  UpdateAccountDto,
} from './dto';

@Injectable()
export class AccountService {
  private readonly DP = 2;

  constructor(
    private readonly accountRepo: AccountRepository,
    private readonly customerRepo: CustomerRepository,
    private readonly generalLedgerRepo: GeneralLedgerRepository,
    private readonly calc: Calculator,
    private readonly accountingService: AccountingService,
    private readonly gAccountService: GAccountService,
  ) {}

  private get db() {
    return this.accountRepo.dbClient;
  }

  async createSavingsAccount({
    dto,
    user,
    requestPath,
    idempotencyKey,
  }: {
    dto: CreateSavingsAccountDto;
    user: ApiReqUser;
    requestPath: string;
    idempotencyKey?: string;
  }) {
    const tenantId = user.tenantId!;
    const userId = user.id;
    const officeId = user.officeId;

    const customer = await this.customerRepo.findOne({
      where: and(
        eq(Customers.id, dto.customerId),
        eq(Customers.tenantId, tenantId),
        eq(Customers.status, CustomerStatus.Active),
        isNull(Customers.deletedAt),
      ),
      selectFn: (customer) => ({
        id: customer.id,
        firstName: customer.firstName,
        lastName: customer.lastName,
        middleName: customer.middleName,
        officeId: customer.officeId,
      }),
    });

    if (!customer) {
      throw new ApiException(ApiErrorCode.BadRequest, 'customer not found', {
        error_code: 'CSA001',
      });
    }

    if (isDefined<number>(officeId) && customer.officeId !== officeId) {
      throw new ApiException(
        ApiErrorCode.AccessForbidden,
        'customer does not belong to the specified office',
        {
          error_code: 'OFFICE_ACCESS_DENIED',
        },
      );
    }

    // fetch the account product...
    const accountProduct = await this.db.query.AccountProducts.findFirst({
      where: and(
        eq(AccountProducts.id, dto.productId),
        eq(AccountProducts.tenantId, tenantId),
      ),
    });

    if (!accountProduct) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'invalid account product id',
        { error_code: 'CSA002' },
      );
    }

    if (accountProduct.type !== AccountProductType.Savings) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'selected product is not a savings account product',
        { error_code: 'CSA003' },
      );
    }

    if (accountProduct.status !== AccountProductStatus.Active) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'selected savings product is not active',
        { error_code: 'CSA004' },
      );
    }

    if (!accountProduct.controlGlAccountId) {
      throw new ApiException(
        ApiErrorCode.InternalServerError,
        'account product is missing a control GL account mapping',
        { error_code: 'CSA005' },
      );
    }

    const openingBalanceMajor = dto.openingBalance ?? '0';
    const hasOpeningBalance = this.calc.isGreaterThan(openingBalanceMajor, '0');

    let cashGlId: string | null = null;

    if (hasOpeningBalance) {
      if (!dto.cashGlCode) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'please provide cash gl code',
          { error_code: 'CSA006' },
        );
      }

      const cashGl = await this.generalLedgerRepo.findOne({
        where: and(
          eq(GeneralLedgers.code, dto.cashGlCode),
          eq(GeneralLedgers.tenantId, tenantId),
          isNull(GeneralLedgers.deletedAt),
        ),
        selectFn: (gl) => ({ id: gl.id, status: gl.status }),
      });

      if (!cashGl) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'default cash vault GL account not found for opening balance funding',
          { error_code: 'CSA007' },
        );
      }

      if (cashGl.status !== GlStatus.Active) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'inactive default cash gl',
          { error_code: 'CSA008' },
        );
      }

      cashGlId = cashGl.id;
    }

    return await this.db.transaction(async (tx) => {
      const transactionAt = dto.createdDate
        ? moment(dto.createdDate, DATE_FORMAT).toDate()
        : new Date();

      const savingsDetailsInput = {
        targetAmount: dto.targetAmount
          ? this.calc.toMinor(dto.targetAmount)
          : null,
        targetDate: dto.targetDate
          ? moment(dto.targetDate, DATE_FORMAT).endOf('day').toDate()
          : null,
        lockPeriodEnd: dto.lockPeriodEnd
          ? moment(dto.lockPeriodEnd, DATE_FORMAT).endOf('day').toDate()
          : null,
        withdrawalCountThisMonth: 0,
      };

      const {
        account,
        accountNumber,
        savingsDetails,
        openingBalanceReference,
      } = await this.gAccountService.createAccountRecord(
        {
          accountName:
            dto.accountName ||
            `${customer.firstName} ${customer.lastName}${
              customer.middleName ? ' ' + customer.middleName : ''
            }`,
          customerId: String(customer.id),
          officeId: customer.officeId,
          tenantId: user.tenantId!,
          userId: user.id,
          userOfficeId: user.officeId,
          productId: dto.productId,
          productType: AccountProductType.Savings,
          openingBalanceMajor,
          openingCashGlId: cashGlId,
          status: dto.activate ? AccountStatus.Active : AccountStatus.Pending,
          createdAt: transactionAt,
          isProductChecked: true,
          product: accountProduct,
          savingsDetailsInput,
        },
        tx,
      );

      if (hasOpeningBalance && cashGlId) {
        const resolvedDetails = [...(savingsDetails ? [savingsDetails] : [])];

        await this.accountingService.postMultiLegTransfer(
          {
            comments: `Initial opening balance deposit for account ${accountNumber}`,
            credits: [
              {
                accountId: account.id,
                amountMajor: openingBalanceMajor,
              },
            ],
            debits: [
              {
                glAccountId: cashGlId,
                amountMajor: openingBalanceMajor,
              },
            ],
            referenceNumber: openingBalanceReference,
            transactionDate: moment(transactionAt).format(DATE_FORMAT),
          },
          {
            officeId: customer.officeId,
            tenantId: tenantId,
            userId,
            requestPath,
            idempotencyKey,
            ...(accountProduct ? { accountProducts: [accountProduct] } : {}),
            ...(resolvedDetails.length > 0
              ? { accountDetails: resolvedDetails }
              : {}),
          },
          tx,
        );
      }

      // fallback in case savingsDetails wasn't created inside createAccountRecord...
      if (!savingsDetails) {
        await this.accountRepo.createSavingDetails(
          {
            accountId: account.id,
            tenantId: user.tenantId!,
            ...savingsDetailsInput,
          },
          tx,
        );
      }

      return plainToInstance(CreateSavingsAcctRespDto, {
        accountId: account.id,
        accountNumber: account.accountNumber,
      });
    });
  }

  async activateAccount(
    accountId: string,
    dto: ActivateAccountDto,
    user: ApiReqUser,
  ) {
    const tenantId = user.tenantId!;
    const officeId = user.officeId;

    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, tenantId),
        ...(isDefined<number>(officeId)
          ? [eq(Accounts.officeId, officeId)]
          : []),
      ),
    });

    if (!account) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account not found',
        { error_code: 'ACA001' },
        HttpStatus.NOT_FOUND,
      );
    }

    if (account.status === AccountStatus.Active) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account is already active',
        { error_code: 'ACA002' },
      );
    }

    const updatedAccount = await this.gAccountService.applyAccountUpdate(
      {
        account,
        patch: {
          status: AccountStatus.Active,
          activationDate: dto.activationDate
            ? moment(dto.activationDate, DATE_FORMAT).toDate()
            : new Date(),
          approvedBy: user.id,
        },
      },
      this.db,
    );

    if (!updatedAccount) {
      throw new ApiException(
        ApiErrorCode.InternalServerError,
        'failed to activate account',
        { error_code: 'ACA003' },
      );
    }

    return plainToInstance(ActivateAccountRespDto, {
      message: 'account activated successfully',
    });
  }

  async updateAccount({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: UpdateAccountDto;
    user: ApiReqUser;
  }) {
    const tenantId = user.tenantId!;
    const officeId = user.officeId;

    // fetch target account within tenant and enforce branch scoping when present...
    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, tenantId),
        isNull(Accounts.deletedAt),
      ),
    });

    if (!account) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account not found',
        { error_code: 'UAC001' },
        HttpStatus.NOT_FOUND,
      );
    }

    if (isDefined<number>(officeId) && account.officeId !== officeId) {
      throw new ApiException(
        ApiErrorCode.AccessForbidden,
        'account does not belong to the specified office',
        { error_code: 'OFFICE_ACCESS_DENIED' },
      );
    }

    // apply account update...
    await this.gAccountService.applyAccountUpdate(
      {
        account,
        patch: dto,
      },
      this.db,
    );

    return plainToInstance(GenericRespDto, {
      message: 'account updated sucessfully',
    });
  }

  async createLoanAccount(dto: CreateLoanAccountDto, user: ApiReqUser) {
    const tenantId = user.tenantId!;
    const officeId = user.officeId;

    // fetch and validate the account product template to inherit GL mappings and limits...
    const accountProduct = await this.db.query.AccountProducts.findFirst({
      where: and(
        eq(AccountProducts.id, dto.productId),
        eq(AccountProducts.tenantId, tenantId),
      ),
    });

    if (!accountProduct) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'invalid account product id',
        { error_code: 'CLA001' },
      );
    }

    if (accountProduct.type !== AccountProductType.Loan) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'selected product is not a loan account product',
        { error_code: 'CLA002' },
      );
    }

    if (accountProduct.status !== AccountProductStatus.Active) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'invalid product status',
        {
          error_code: 'CLA003',
          status: accountProduct.status,
        },
      );
    }

    if (!accountProduct.controlGlAccountId) {
      throw new ApiException(
        ApiErrorCode.InternalServerError,
        'loan account product is missing a control GL account mapping',
        { error_code: 'CLA004' },
      );
    }

    if (!accountProduct.incomeGlAccountId) {
      throw new ApiException(
        ApiErrorCode.InternalServerError,
        'loan account product is missing an income GL account mapping',
        { error_code: 'CLA005' },
      );
    }

    // validate loan product limits and charge details in one unified step...
    this.gAccountService.validateLoanAccountParameters({
      principalAmountMajor: dto.principalAmount,
      tenor: dto.tenor,
      chargeValue: dto.chargeValue,
      chargeCalculationType: dto.chargeCalculationType,
      chargeTime: dto.chargeTime,
      feeGlCodeOrId: accountProduct.feeIncomeGlAccountId,
      productMinAmount: accountProduct.minAmount,
      productMaxAmount: accountProduct.maxAmount,
      productMinTenor: accountProduct.minTenor,
      productMaxTenor: accountProduct.maxTenor,
    });

    const customer = await this.customerRepo.findOne({
      where: and(
        eq(Customers.id, dto.customerId),
        eq(Customers.tenantId, tenantId),
        eq(Customers.status, CustomerStatus.Active),
        isNull(Customers.deletedAt),
      ),
      selectFn: (customer) => ({
        id: customer.id,
        firstName: customer.firstName,
        lastName: customer.lastName,
        middleName: customer.middleName,
        officeId: customer.officeId,
      }),
    });

    if (!customer) {
      throw new ApiException(ApiErrorCode.BadRequest, 'customer not found', {
        error_code: 'CLA006',
      });
    }

    if (isDefined<number>(officeId) && customer.officeId !== officeId) {
      throw new ApiException(
        ApiErrorCode.AccessForbidden,
        'customer does not belong to the specified office',
        {
          error_code: 'OFFICE_ACCESS_DENIED',
        },
      );
    }

    if (dto.repaymentAccountId || dto.disbursementAccountId) {
      const linkedAccountIds = Array.from(
        new Set(
          [dto.repaymentAccountId, dto.disbursementAccountId].filter(
            Boolean,
          ) as string[],
        ),
      );

      const linkedAccounts = await this.accountRepo.findAll({
        where: and(
          inArray(schema.Accounts.id, linkedAccountIds),
          eq(schema.Accounts.tenantId, user.tenantId!),
          eq(schema.Accounts.customerId, String(customer.id)),
        ),
      });

      if (linkedAccounts.length !== linkedAccountIds.length) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'one or more linked accounts were not found or do not belong to this customer',
          { error_code: 'CLA007' },
        );
      }
    }

    let accountId: string | null = null;
    let accountNumber: string | null = null;

    await this.db.transaction(async (tx) => {
      const accountName =
        dto.accountName ||
        `${customer.firstName} ${customer.lastName}${customer.middleName ? ' ' + customer.middleName : ''}`;

      const principalMinor = this.calc.toMinor(dto.principalAmount);
      const chargeValueMajor = this.calc.round(dto.chargeValue || '0', 4);

      const loanDetailsInput = {
        disbursementAccountId: dto.disbursementAccountId || null,
        repaymentAccountId: dto.repaymentAccountId || null,
        principalAmount: principalMinor,
        outstandingBalance: principalMinor,
        tenor: dto.tenor,
        repaymentFrequency: dto.repaymentFrequency,
        interestRate: this.calc.round(dto.interestRate, this.DP),
        status: LoanStatus.Pending,
        chargeCalculationType:
          dto.chargeCalculationType || ChargeCalculationType.Fixed,
        chargeTime: dto.chargeTime || ChargeTime.Upfront,
        chargeValue: chargeValueMajor,
        moratoriumType: dto.moratoriumType || MoratoriumType.None,
        repaymentProcessingStrategy:
          dto.repaymentProcessingStrategy || RepaymentProcessingStrategy.PCI,
        moratoriumPeriod: dto.moratoriumPeriod || 0,
        incomeGlAccountId: accountProduct.incomeGlAccountId!,
        ...(accountProduct.feeIncomeGlAccountId && {
          feeIncomeGlAccountId: accountProduct.feeIncomeGlAccountId,
        }),
        repaymentStartDate: this.gAccountService
          .calculateRepaymentNextDate(
            moment(dto.createdDate),
            dto.repaymentFrequency,
          )
          .toDate(),
      };

      const {
        account,
        loanDetails,
        accountNumber: acctNumber,
      } = await this.gAccountService.createAccountRecord(
        {
          tenantId: user.tenantId!,
          productId: dto.productId,
          productType: AccountProductType.Loan,
          customerId: String(customer.id),
          accountName,
          officeId: customer.officeId,
          userId: user.id,
          userOfficeId: officeId,
          status: AccountStatus.Pending,
          openingBalanceMajor: '0',
          isProductChecked: true,
          product: accountProduct,
          loanDetailsInput,
          ...(dto.createdDate && {
            createdAt: moment(dto.createdDate, DATE_FORMAT).toDate(),
          }),
        },
        tx,
      );

      if (!loanDetails) {
        await this.accountRepo.createLoanDetails(
          {
            accountId: account.id,
            tenantId,
            ...loanDetailsInput,
          },
          tx,
        );
      }

      accountId = account.id;
      accountNumber = acctNumber;
    });

    if (!accountId || !accountNumber) {
      throw new ApiException(
        ApiErrorCode.InternalServerError,
        'failed to create loan account record',
        { error_code: 'CLA008' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    return plainToInstance(CreateLoanAcctRespDto, {
      accountId,
      accountNumber,
    });
  }

  async getAccounts(query: GetAccountsQueryDto, user: ApiReqUser) {
    const page = query.page || 1;
    const limit = query.limit || 10;
    const offset = (page - 1) * limit;
    const tenantId = user.tenantId!;
    const officeId = user.officeId;

    const conditions = [
      eq(Accounts.tenantId, tenantId),
      ...(isDefined<number>(officeId) ? [eq(Accounts.officeId, officeId)] : []),
      isNull(Accounts.deletedAt),
    ];

    if (query.customerId) {
      conditions.push(eq(Accounts.customerId, query.customerId));
    }
    if (query.type) {
      conditions.push(eq(Accounts.type, query.type));
    }
    if (query.status) {
      conditions.push(eq(Accounts.status, query.status));
    }
    if (query.search) {
      if (isNumber(query.search)) {
        conditions.push(like(Accounts.accountNumber, `%${query.search}%`));
      } else {
        conditions.push(like(Accounts.accountName, `%${query.search}%`));
      }

      // conditions.push(
      //   or(
      //     like(Accounts.accountNumber, `%${query.search}%`),
      //     like(Accounts.accountName, `%${query.search}%`),
      //   )!,
      // );
    }

    const whereClause = and(...conditions);

    // fetch total matching records count...
    const totalCount = await this.accountRepo.count(whereClause);

    // fetch paginated account records...
    const accountsList = await this.db
      .select()
      .from(Accounts)
      .where(whereClause)
      .limit(limit)
      .offset(offset)
      .orderBy(desc(Accounts.createdAt));

    // batch-prefetch products and loan/savings details for the current page to avoid N+1 queries...
    const productIds = Array.from(
      new Set(
        accountsList.map((acc) => acc.productId).filter(Boolean) as string[],
      ),
    );

    const loanAccountIds = accountsList
      .filter((acc) => acc.type === AccountProductType.Loan)
      .map((acc) => acc.id);

    const savingsAccountIds = accountsList
      .filter((acc) => acc.type === AccountProductType.Savings)
      .map((acc) => acc.id);

    const [productsList, loanDetailsList, savingsDetailsList] =
      await Promise.all([
        productIds.length > 0
          ? this.db
              .select()
              .from(AccountProducts)
              .where(
                and(
                  inArray(AccountProducts.id, productIds),
                  eq(AccountProducts.tenantId, tenantId),
                ),
              )
          : (Promise.resolve(
              [],
            ) as unknown as (typeof AccountProducts.$inferSelect)[]),
        loanAccountIds.length > 0
          ? this.db
              .select()
              .from(LoanDetails)
              .where(
                and(
                  inArray(LoanDetails.accountId, loanAccountIds),
                  eq(LoanDetails.tenantId, tenantId),
                ),
              )
          : (Promise.resolve(
              [],
            ) as unknown as (typeof LoanDetails.$inferSelect)[]),
        savingsAccountIds.length > 0
          ? this.db
              .select()
              .from(SavingsDetails)
              .where(
                and(
                  inArray(SavingsDetails.accountId, savingsAccountIds),
                  eq(SavingsDetails.tenantId, tenantId),
                ),
              )
          : (Promise.resolve(
              [],
            ) as unknown as (typeof SavingsDetails.$inferSelect)[]),
      ]);

    const productMap = new Map(productsList.map((p) => [p.id, p]));
    const loanDetailsMap = new Map(
      loanDetailsList.map((d) => [d.accountId, d]),
    );
    const savingsDetailsMap = new Map(
      savingsDetailsList.map((d) => [d.accountId, d]),
    );

    // resolve config, details, and available balance per account using pre-fetched maps...
    const formattedData = await Promise.all(
      accountsList.map(async (acc) => {
        const prefetchedProduct = acc.productId
          ? (productMap.get(acc.productId) ?? null)
          : null;

        const prefetchedDetails =
          acc.type === AccountProductType.Loan
            ? (loanDetailsMap.get(acc.id) ?? null)
            : acc.type === AccountProductType.Savings
              ? (savingsDetailsMap.get(acc.id) ?? null)
              : null;

        const { loanDetails, savingsDetails } =
          await this.gAccountService.resolveAccountDetailsWithConfig({
            accountId: acc.id,
            tenantId,
            officeId,
            account: acc,
            product: prefetchedProduct,
            accountDetails: prefetchedDetails,
            tx: this.db,
          });

        const availableBalance =
          await this.gAccountService.resolveAvailableBalance({
            account: acc,
            product: prefetchedProduct,
            accountDetails: savingsDetails ?? loanDetails,
            tx: this.db,
          });

        return {
          ...acc,
          availableBalance: this.calc.toMajorStr(availableBalance, this.DP),
          bookBalance: this.calc.toMajorStr(acc.bookBalance, this.DP),
          savingsDetails,
          loanDetails,
        };
      }),
    );

    return plainToInstance(PaginatedAccountsRespDto, {
      data: formattedData,
      meta: calculatePaginationMeta(totalCount, page, limit),
    });
  }

  async getSingleAccount(accountId: string, user: ApiReqUser) {
    const officeId = user.officeId;

    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, user.tenantId!),
        isNull(Accounts.deletedAt),
      ),
    });

    if (!account) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account not found',
        { error_code: 'ANF001' },
        HttpStatus.NOT_FOUND,
      );
    }

    if (isDefined<number>(officeId) && account.officeId !== officeId) {
      throw new ApiException(
        ApiErrorCode.AccessForbidden,
        'account does not belong to the specified office',
        {
          error_code: 'OFFICE_ACCESS_DENIED',
        },
      );
    }

    const {
      loanDetails: accLoanDetails,
      savingsDetails: accSavingsDetails,
      product,
    } = await this.gAccountService.resolveAccountDetailsWithConfig({
      accountId,
      tenantId: user.tenantId!,
      account,
      officeId,
      tx: this.db,
    });

    // calculate available balance...
    const availableBalance = this.gAccountService.resolveAvailableBalance({
      account,
      product,
      accountDetails: accSavingsDetails,
      tx: this.db,
    });

    const result = {
      ...account,
      availableBalance: this.calc.toMajorStr(availableBalance, this.DP),
      bookBalance: this.calc.toMajorStr(account.bookBalance, this.DP),
      savingsDetails: accSavingsDetails,
      loanDetails: accLoanDetails,
    };

    return plainToInstance(AccountItemRespDto, result);
  }

  async blockDebitPosting({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: PlaceAccountRestrictionDto;
    user: ApiReqUser;
  }) {
    const { tenantId, officeId } = user;

    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, tenantId!),
        ...(isDefined<number>(officeId)
          ? [eq(Accounts.officeId, officeId)]
          : []),
        isNull(Accounts.deletedAt),
      ),
    });
    if (!account)
      throw new ApiException(ApiErrorCode.InvalidAccount, 'invalid account', {
        error_code: 'BDP001',
      });

    if (account.postNoDebit) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account already on post no debit',
        {
          error_code: 'BDP002',
        },
      );
    }

    await this.gAccountService.applyAccountUpdate(
      {
        account,
        patch: {
          postNoDebit: true,
          restrictionReason: dto.restrictionReason,
        },
      },
      this.db,
    );

    return plainToInstance(GenericRespDto, {
      message: 'account sucessfully placed on post no debit (PnD)',
    });
  }

  async unblockDebitPosting(accountId: string, user: ApiReqUser) {
    const { tenantId, officeId } = user;

    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, tenantId!),
        ...(isDefined<number>(officeId)
          ? [eq(Accounts.officeId, officeId)]
          : []),
      ),
    });

    if (!account)
      throw new ApiException(ApiErrorCode.InvalidAccount, 'invalid account', {
        error_code: 'UDP001',
      });

    if (!account.postNoDebit) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account does not have post no debit restriction',
        {
          error_code: 'UDP002',
        },
      );
    }

    await this.gAccountService.applyAccountUpdate(
      {
        account,
        patch: {
          postNoDebit: false,
          ...(!account.postNoCredit && { restrictionReason: null }),
        },
      },
      this.db,
    );

    return plainToInstance(GenericRespDto, {
      message: 'account successfully removed from post no debit (PnD)',
    });
  }

  async blockCreditPosting({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: PlaceAccountRestrictionDto;
    user: ApiReqUser;
  }) {
    const { tenantId, officeId } = user;

    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, tenantId!),
        ...(isDefined<number>(officeId)
          ? [eq(Accounts.officeId, officeId)]
          : []),
        isNull(Accounts.deletedAt),
      ),
    });

    if (!account)
      throw new ApiException(ApiErrorCode.InvalidAccount, 'invalid account', {
        error_code: 'BCP001',
      });

    if (account.postNoCredit) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account already on post no credit',
        {
          error_code: 'BCP002',
        },
      );
    }

    await this.gAccountService.applyAccountUpdate(
      {
        account,
        patch: {
          postNoCredit: true,
          restrictionReason: dto.restrictionReason,
        },
      },
      this.db,
    );

    return plainToInstance(GenericRespDto, {
      message: 'account sucessfully placed on post no credit (PnC)',
    });
  }

  async unblockCreditPosting(accountId: string, user: ApiReqUser) {
    const { tenantId, officeId } = user;

    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, tenantId!),
        ...(isDefined<number>(officeId)
          ? [eq(Accounts.officeId, officeId)]
          : []),
        isNull(Accounts.deletedAt),
      ),
    });

    if (!account)
      throw new ApiException(ApiErrorCode.InvalidAccount, 'invalid account', {
        error_code: 'UCP001',
      });

    if (!account.postNoCredit) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account does not have post no credit restriction',
        {
          error_code: 'UCP002',
        },
      );
    }

    await this.gAccountService.applyAccountUpdate(
      {
        account,
        patch: {
          postNoCredit: false,
          ...(!account.postNoDebit && { restrictionReason: null }),
        },
      },
      this.db,
    );

    return plainToInstance(GenericRespDto, {
      message: 'account successfully removed from post no credit (PnC)',
    });
  }
}
