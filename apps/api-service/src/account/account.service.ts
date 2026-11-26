import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import type { CoreReqUser } from '@lib/common/src/types';
// ext-libs...
import { plainToInstance } from 'class-transformer';
import { and, desc, eq, inArray, isNull, like } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import moment from 'moment';
import { uuidv7 } from 'uuidv7';

import {
  AccountProductStatus,
  AccountProductType,
  AccountRepository,
  AccountStatus,
  ChargeCalculationType,
  ChargeTime,
  CustomerRepository,
  CustomerStatus,
  DATABASE_CONNECTION,
  DBTransaction,
  GeneralLedgerRepository,
  GlStatus,
  LoanRepaymentFrequency,
  LoanStatus,
  MoratoriumType,
  RepaymentProcessingStrategy,
  TransactionCategory,
  TransactionStatus,
} from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';
import {
  AccountProducts,
  Accounts,
  Customers,
  GeneralLedgers,
  LoanDetails,
  SavingsDetails,
  Transactions,
} from '@libs/database/drizzle/schemas';
// libs...
import {
  calculatePaginationMeta,
  Calculator,
  DATE_FORMAT,
  isNumber,
} from '@libs/common';
import { PlaceAccountRestrictionDto } from '@libs/common/dto';
import { GAccountService } from '@libs/modules';

import { GenericRespDto } from '../common/dto';
import { ApiErrorCode } from '../common/enums';
import { ApiException } from '../common/exception';
import { TransactionService } from '../transaction/transaction.service';
import {
  AccountItemRespDto,
  ActivateAccountDto,
  ActivateAccountRespDto,
  CreateLoanAccountDto,
  CreateLoanAcctRespDto,
  CreateSavingsAccountDto,
  CreateSavingsAcctRespDto,
  GetAccountsQueryDto,
  PaginatedAccountsRespDto,
} from './dto';

@Injectable()
export class AccountService {
  private readonly DP = 2;

  constructor(
    private readonly accountRepo: AccountRepository,
    private readonly customerRepo: CustomerRepository,
    private readonly generalLedgerRepo: GeneralLedgerRepository,
    @Inject(DATABASE_CONNECTION)
    private readonly db: NodePgDatabase<typeof schema>,
    private readonly calc: Calculator,
    private readonly transactionService: TransactionService,
    private readonly gAccountService: GAccountService,
  ) {}

  async createSavingsAccount(dto: CreateSavingsAccountDto, user: CoreReqUser) {
    const { tenantId } = user;

    const customer = await this.customerRepo.findOne({
      where: and(
        eq(Customers.id, dto.customerId),
        eq(Customers.tenantId, tenantId!),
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

    // fetch the account product to inherit its bound General Ledger accounts...
    const accountProduct = await this.db.query.AccountProducts.findFirst({
      where: and(
        eq(AccountProducts.id, dto.productId),
        eq(AccountProducts.tenantId, tenantId!),
      ),
      columns: {
        id: true,
        type: true,
        controlGlAccountId: true,
        feeIncomeGlAccountId: true,
      },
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

    if (!accountProduct.controlGlAccountId) {
      throw new ApiException(
        ApiErrorCode.InternalServerError,
        'account product is missing a control GL account mapping',
        { error_code: 'CSA004' },
      );
    }

    // if an opening balance is provided, resolve the default cash/vault GL account...
    const openingBalanceMajor = dto.openingBalance ?? '0';
    const hasOpeningBalance = this.calc.isGreaterThan(openingBalanceMajor, '0');

    let cashGlId: string | null = null;

    if (hasOpeningBalance) {
      if (!dto.cashGlCode) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'please provide cash gl code',
          { error_code: 'CSA005' },
        );
      }

      const defaultCashGl = await this.generalLedgerRepo.findOne({
        where: and(
          eq(GeneralLedgers.code, dto.cashGlCode),
          eq(GeneralLedgers.tenantId, tenantId!),
          isNull(GeneralLedgers.deletedAt),
        ),
        selectFn: (gl) => ({ id: gl.id, status: gl.status }),
      });

      if (!defaultCashGl) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'default cash vault GL account not found for opening balance funding',
          { error_code: 'CSA005' },
        );
      }

      if (defaultCashGl.status !== GlStatus.Active) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'inactive default cash gl',
          { error_code: 'CSA006' },
        );
      }

      cashGlId = defaultCashGl.id;
    }

    return await this.db.transaction(async (tx) => {
      const transactionAt = dto.createdDate
        ? moment(dto.createdDate, DATE_FORMAT).toDate()
        : new Date();

      const createdAccount = await this.createAccountRecord(
        {
          accountName:
            dto.accountName ||
            `${customer.firstName} ${customer.lastName}${
              customer.middleName ? ' ' + customer.middleName : ''
            }`,
          customerId: String(customer.id),
          officeId: Number(customer.officeId),
          tenantId: user.tenantId!,
          userId: user.id,
          productId: dto.productId,
          productType: AccountProductType.Savings,
          openingBalanceMajor,
          openingCashGlId: cashGlId,
          status: dto.activate ? AccountStatus.Active : AccountStatus.Pending,
          createdAt: transactionAt,
          isProductChecked: true,
        },
        tx,
      );

      // create savings details record...
      const targetAmountBigInt = dto.targetAmount
        ? this.calc.toMinor(dto.targetAmount)
        : null;

      await this.accountRepo.createSavingDetails(
        {
          accountId: createdAccount.accountId,
          tenantId: user.tenantId!,
          targetAmount: targetAmountBigInt,
          targetDate: dto.targetDate
            ? moment(dto.targetDate, DATE_FORMAT).endOf('day').toDate()
            : null,
          lockPeriodEnd: dto.lockPeriodEnd
            ? moment(dto.lockPeriodEnd, DATE_FORMAT).endOf('day').toDate()
            : null,
          withdrawalCountThisMonth: 0,
        },
        tx,
      );

      // handle opening balance posting via multi-leg ledger transfer...
      if (hasOpeningBalance && cashGlId && dto.activate) {
        const reference =
          dto.reference || `OPEN_BAL_${createdAccount.accountNumber}`;

        await this.transactionService.postMultiLegTransfer(
          {
            comments: `Initial opening balance deposit for account ${createdAccount.accountNumber}`,
            credits: [
              {
                accountId: createdAccount.accountId,
                amountMajor: openingBalanceMajor,
              },
            ],
            debits: [
              {
                glAccountId: cashGlId,
                amountMajor: openingBalanceMajor,
              },
            ],
            referenceNumber: reference,
            transactionDate: moment(transactionAt).format(DATE_FORMAT),
          },
          {
            officeId: Number(customer.officeId),
            tenantId: user.tenantId!,
            userId: user.id,
          },
          { throwApiError: true, dbTrnx: tx },
        );

        // update customer account book balance with the opening deposit...
        await tx
          .update(Accounts)
          .set({
            bookBalance: this.calc.toMinor(openingBalanceMajor),
            updatedAt: new Date(),
          })
          .where(eq(Accounts.id, createdAccount.accountId));

        // insert transaction audit record...
        await tx.insert(Transactions).values({
          id: uuidv7(),
          tenantId: user.tenantId!,
          senderAccountId: null,
          receiverAccountId: createdAccount.accountId,
          amount: this.calc.toMinor(openingBalanceMajor),
          fee: 0n,
          category: TransactionCategory.Deposit,
          status: TransactionStatus.Successful,
          reference: reference,
          narration: `Initial opening deposit for account ${createdAccount.accountNumber}`,
          officeId: Number(customer.officeId),
          createdBy: user.id,
          createdAt: transactionAt,
          updatedAt: transactionAt,
        });
      }

      return plainToInstance(CreateSavingsAcctRespDto, {
        accountId: createdAccount.accountId,
        accountNumber: createdAccount.accountNumber,
      });
    });
  }

  async activateAccount(
    accountId: string,
    dto: ActivateAccountDto,
    user: CoreReqUser,
  ) {
    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, user.tenantId!),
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

    const updated = await this.accountRepo.update(eq(Accounts.id, accountId), {
      status: AccountStatus.Active,
      approvedBy: user.id,
      activationDate: dto.activationDate
        ? moment(dto.activationDate, DATE_FORMAT).toDate()
        : new Date(),
    });

    if (!updated) {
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

  async createLoanAccount(dto: CreateLoanAccountDto, user: CoreReqUser) {
    const { tenantId } = user;

    // fetch and validate the account product template to inherit GL mappings and limits...
    const accountProduct = await this.db.query.AccountProducts.findFirst({
      where: and(
        eq(AccountProducts.id, dto.productId),
        eq(AccountProducts.tenantId, tenantId!),
      ),
      columns: {
        id: true,
        type: true,
        status: true,
        controlGlAccountId: true,
        incomeGlAccountId: true,
        feeIncomeGlAccountId: true,
        minAmount: true,
        maxAmount: true,
        minTenor: true,
        maxTenor: true,
      },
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
        eq(Customers.tenantId, tenantId!),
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

    // validate linked accounts if provided...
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

    let accountId: string | null = null,
      accountNumber: string | null = null;

    await this.db.transaction(async (tx) => {
      const accountName =
        dto.accountName ||
        `${customer.firstName} ${customer.lastName}${customer.middleName ? ' ' + customer.middleName : ''}`;

      const createdAccount = await this.createAccountRecord(
        {
          tenantId: user.tenantId!,
          productId: dto.productId,
          productType: AccountProductType.Loan,
          customerId: String(customer.id),
          accountName,
          officeId: Number(customer.officeId),
          userId: user.id,
          status: AccountStatus.Pending,
          openingBalanceMajor: '0',
          isProductChecked: true, // product already validated above...
          ...(dto.createdDate && {
            createdAt: moment(dto.createdDate, DATE_FORMAT).toDate(),
          }),
        },
        tx,
      );

      const principalMinor = this.calc.toMinor(dto.principalAmount);
      const chargeValueMajor = this.calc.round(dto.chargeValue || '0', 4);

      await this.accountRepo.createLoanDetails(
        {
          accountId: createdAccount.accountId,
          tenantId: user.tenantId!,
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
          repaymentStartDate: this.calculateRepaymentNextDate(
            moment(dto.createdDate),
            dto.repaymentFrequency,
          ).toDate(),
        },
        tx,
      );

      accountId = createdAccount.accountId;
      accountNumber = createdAccount.accountNumber;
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

  async getAccounts(query: GetAccountsQueryDto, user: CoreReqUser) {
    const page = query.page || 1;
    const limit = query.limit || 10;
    const offset = (page - 1) * limit;
    const tenantId = user.tenantId!;

    const conditions = [
      eq(Accounts.tenantId, tenantId),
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

  async getSingleAccount(accountId: string, user: CoreReqUser) {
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

    const {
      loanDetails: accLoanDetails,
      savingsDetails: accSavingsDetails,
      product,
    } = await this.gAccountService.resolveAccountDetailsWithConfig({
      accountId,
      tenantId: user.tenantId!,
      account,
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
    user: CoreReqUser;
  }) {
    const { tenantId } = user;
    const account = await this.accountRepo.findOne({
      selectFn: (table) => ({
        id: table.id,
        status: table.status,
        pnd: table.postNoDebit,
      }),
      where: and(eq(Accounts.id, accountId), eq(Accounts.tenantId, tenantId!)),
    });
    if (!account)
      throw new ApiException(ApiErrorCode.InvalidAccount, 'invalid account', {
        error_code: 'BDP001',
      });

    if (account.pnd) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account already on post no debit',
        {
          error_code: 'BDP002',
        },
      );
    }

    await this.accountRepo.update(eq(Accounts.id, accountId), {
      postNoDebit: true,
      restrictionReason: dto.restrictionReason,
    });

    return plainToInstance(GenericRespDto, {
      message: 'account sucessfully placed on post no debit (PnD)',
    });
  }

  async unblockDebitPosting(accountId: string, user: CoreReqUser) {
    const { tenantId } = user;
    const account = await this.accountRepo.findOne({
      selectFn: (table) => ({
        id: table.id,
        status: table.status,
        pnd: table.postNoDebit,
        pnc: table.postNoCredit,
      }),
      where: and(eq(Accounts.id, accountId), eq(Accounts.tenantId, tenantId!)),
    });
    if (!account)
      throw new ApiException(ApiErrorCode.InvalidAccount, 'invalid account', {
        error_code: 'UDP001',
      });

    if (!account.pnd) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account does not have post no debit restriction',
        {
          error_code: 'UDP002',
        },
      );
    }

    await this.accountRepo.update(eq(Accounts.id, accountId), {
      postNoDebit: false,
      ...(!account.pnc && { restrictionReason: null }),
    });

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
    user: CoreReqUser;
  }) {
    const { tenantId } = user;

    const account = await this.accountRepo.findOne({
      selectFn: (table) => ({
        id: table.id,
        status: table.status,
        pnc: table.postNoCredit,
      }),
      where: and(eq(Accounts.id, accountId), eq(Accounts.tenantId, tenantId!)),
    });

    if (!account)
      throw new ApiException(ApiErrorCode.InvalidAccount, 'invalid account', {
        error_code: 'BCP001',
      });

    if (account.pnc) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account already on post no credit',
        {
          error_code: 'BCP002',
        },
      );
    }

    await this.accountRepo.update(eq(Accounts.id, accountId), {
      postNoCredit: true,
      restrictionReason: dto.restrictionReason,
    });

    return plainToInstance(GenericRespDto, {
      message: 'account sucessfully placed on post no credit (PnC)',
    });
  }

  async unblockCreditPosting(accountId: string, user: CoreReqUser) {
    const { tenantId } = user;

    const account = await this.accountRepo.findOne({
      selectFn: (table) => ({
        id: table.id,
        status: table.status,
        pnd: table.postNoDebit,
        pnc: table.postNoCredit,
      }),
      where: and(eq(Accounts.id, accountId), eq(Accounts.tenantId, tenantId!)),
    });

    if (!account)
      throw new ApiException(ApiErrorCode.InvalidAccount, 'invalid account', {
        error_code: 'UCP001',
      });

    if (!account.pnc) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'account does not have post no credit restriction',
        {
          error_code: 'UCP002',
        },
      );
    }

    await this.accountRepo.update(eq(Accounts.id, accountId), {
      postNoCredit: false,
      ...(!account.pnd && { restrictionReason: null }),
    });

    return plainToInstance(GenericRespDto, {
      message: 'account successfully removed from post no credit (PnC)',
    });
  }

  /**
   * internal service layer helper to strictly handle account record creation.
   * No validations are performed here.
   */
  async createAccountRecord(
    data: {
      tenantId: number;
      customerId: string;
      accountName: string;
      officeId: number;
      userId: string;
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
    },
    tx?: DBTransaction,
  ) {
    const dbClient = (tx || this.db) as typeof this.db;

    // generate the deterministic account number...
    const accountNumber = await this.gAccountService.generateAccountNumber(
      data.tenantId,
      data.officeId,
      dbClient,
    );

    // if product type is passed don't check product else check, but for loan verify productId or custom data...
    let accountProduct:
      | {
          id: string;
          status: AccountProductStatus;
          type: AccountProductType;
        }
      | undefined = undefined;

    const shouldCheckProduct =
      !data.isProductChecked || data.productType === AccountProductType.Loan;

    if (shouldCheckProduct) {
      accountProduct = await dbClient.query.AccountProducts.findFirst({
        where: and(
          eq(AccountProducts.id, data.productId),
          eq(AccountProducts.tenantId, data.tenantId),
        ),
        columns: { id: true, type: true, status: true },
      });

      if (!accountProduct) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'invalid account product id',
          { error_code: 'CAR001', productId: data.productId },
        );
      }

      if (accountProduct.type !== data.productType) {
        throw new ApiException(
          ApiErrorCode.InternalServerError,
          'invalid account product type',
          { error_code: 'CAR002', type: accountProduct.type },
        );
      }

      if (accountProduct.status !== AccountProductStatus.Active) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'invalid product status',
          {
            error_code: 'CAR003',
            status: accountProduct.status,
          },
        );
      }
    }

    const balance = this.calc.toMinor(data.openingBalanceMajor || 0);
    if (this.calc.isGreaterThan(balance, 0n) && !data.openingCashGlId) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'please provide opening balance cash gl',
        { error_code: 'CAR004' },
      );
    }

    const createdAt = data.createdAt || new Date();
    // insert into db via repository layer...
    const account = await this.accountRepo.create(
      {
        tenantId: data.tenantId,
        productId: data.productId,
        type: data.productType,
        customerId: data.customerId,
        accountName: data.accountName,
        accountNumber,
        officeId: data.officeId,
        lienAmount: BigInt('0'),
        postNoCredit: data.pnc || false,
        postNoDebit: data.pnd || false,
        bookBalance: balance,
        status: data.status || AccountStatus.Pending,
        approvedBy: data.userId,
        createdBy: data.userId,
        activationDate: data.status === AccountStatus.Active ? createdAt : null,
        createdAt,
        reference: data.externalId || null,
      },
      tx,
    );

    if (!account) {
      throw new ApiException(
        ApiErrorCode.InternalServerError,
        'failed to create account record',
        { error_code: 'CAR005' },
      );
    }

    return { accountId: account.id, accountNumber: account.accountNumber };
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
