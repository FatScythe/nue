import { HttpStatus, Injectable } from '@nestjs/common';

import { plainToInstance } from 'class-transformer';
import { and, desc, eq, inArray, isNull, like } from 'drizzle-orm';
import moment from 'moment';

import {
  AccountProducts,
  AccountProductStatus,
  AccountProductType,
  AccountRepository,
  Accounts,
  AccountStatus,
  ChargeCalculationType,
  ChargeTime,
  Customers,
  CustomerStatus,
  GeneralLedgers,
  GlStatus,
  LoanStatus,
  MoratoriumType,
  RepaymentProcessingStrategy,
} from '@libs/database';
import {
  calculatePaginationMeta,
  Calculator,
  DATE_FORMAT,
  isDefined,
  isNumber,
  PortalReqUser,
} from '@libs/common';
import {
  AddLoopEntryDto,
  CreateLoanAccountDto,
  CreateSavingsAccountDto,
  GetAccountsQueryDto,
  UpdateAccountDto,
} from '@libs/common/dto';
import { GAccountService } from '@libs/modules';

import { AccountingService } from '../accounting/accounting.service';
import { ClientException } from '../common/exceptions';

@Injectable()
export class AccountService {
  private readonly DP = 2;

  constructor(
    private readonly accountRepo: AccountRepository,
    private readonly calc: Calculator,
    private readonly gAccountService: GAccountService,
    private readonly accountingService: AccountingService,
  ) {}

  private get db() {
    return this.accountRepo.dbClient;
  }

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'ATS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }

  async createSavingsAccount({
    dto,
    user,
    requestPath,
    idempotencyKey,
  }: {
    dto: CreateSavingsAccountDto;
    user: PortalReqUser;
    requestPath: string;
    idempotencyKey?: string;
  }) {
    const tenantId = user.tenantId!;
    const userId = user.sub;
    const officeId = user.officeId;

    const [customer] = await this.db
      .select({
        id: Customers.id,
        firstName: Customers.firstName,
        lastName: Customers.lastName,
        middleName: Customers.middleName,
        officeId: Customers.officeId,
      })
      .from(Customers)
      .where(
        and(
          eq(Customers.id, dto.customerId),
          eq(Customers.tenantId, tenantId),
          eq(Customers.status, CustomerStatus.Active),
          isNull(Customers.deletedAt),
        ),
      )
      .limit(1);

    if (!customer) {
      this.throwClientError({ message: 'Invalid customer', code: 'CSA001' });
    }

    if (isDefined<number>(officeId) && customer.officeId !== officeId) {
      this.throwClientError({
        message: 'Customer does not belong to the specified office',
        code: 'OFFICE_ACCESS_DENIED',
        httpStatus: HttpStatus.FORBIDDEN,
      });
    }

    // fetch the account product...
    const [accountProduct] = await this.db
      .select()
      .from(AccountProducts)
      .where(
        and(
          eq(AccountProducts.id, dto.productId),
          eq(AccountProducts.tenantId, tenantId),
        ),
      )
      .limit(1);

    if (!accountProduct) {
      this.throwClientError({
        message: 'Invalid account product',
        code: 'CSA002',
      });
    }

    if (accountProduct.type !== AccountProductType.Savings) {
      this.throwClientError({
        message: 'Selected product is not a savings account product',
        code: 'CSA003',
      });
    }

    if (accountProduct.status !== AccountProductStatus.Active) {
      this.throwClientError({
        message: 'Selected savings product is not active',
        code: 'CSA004',
      });
    }

    if (!accountProduct.controlGlAccountId) {
      this.throwClientError({
        message: 'Account product is missing a control GL account mapping',
        code: 'CSA005',
      });
    }

    const openingBalanceMajor = dto.openingBalance ?? '0';
    const hasOpeningBalance = this.calc.isGreaterThan(openingBalanceMajor, '0');

    let cashGlId: string | null = null;

    if (hasOpeningBalance) {
      if (!dto.cashGlCode) {
        this.throwClientError({
          message: 'Please provide cash gl code',
          code: 'CSA006',
        });
      }

      const [cashGl] = await this.db
        .select({ id: GeneralLedgers.id, status: GeneralLedgers.status })
        .from(GeneralLedgers)
        .where(
          and(
            eq(GeneralLedgers.code, dto.cashGlCode),
            eq(GeneralLedgers.tenantId, tenantId),
            isNull(GeneralLedgers.deletedAt),
          ),
        )
        .limit(1);

      if (!cashGl) {
        this.throwClientError({
          message:
            'Default cash vault GL account not found for opening balance funding',
          code: 'CSA007',
        });
      }

      if (cashGl.status !== GlStatus.Active) {
        this.throwClientError({
          message: 'Inactive default cash gl',
          code: 'CSA008',
        });
      }

      cashGlId = cashGl.id;
    }

    const { accountId, accountNumber } = await this.db.transaction(
      async (tx) => {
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
            userId,
            userOfficeId: officeId,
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

        return {
          accountId: account.id,
          accountNumber: account.accountNumber,
        };
      },
    );

    return {
      message: 'Savings account created successfully',
      data: { accountId, accountNumber },
    };
  }

  async createLoanAccount(dto: CreateLoanAccountDto, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const userId = user.sub;
    const officeId = user.officeId;

    // fetch and validate the account product template to inherit GL mappings and limits...
    const [accountProduct] = await this.db
      .select()
      .from(AccountProducts)
      .where(
        and(
          eq(AccountProducts.id, dto.productId),
          eq(AccountProducts.tenantId, tenantId),
        ),
      )
      .limit(1);

    if (!accountProduct) {
      this.throwClientError({
        message: 'Invalid account product',
        code: 'CLA001',
      });
    }

    if (accountProduct.type !== AccountProductType.Loan) {
      this.throwClientError({
        message: 'Selected product is not a loan account product',
        code: 'CLA002',
      });
    }

    if (accountProduct.status !== AccountProductStatus.Active) {
      this.throwClientError({
        message: 'Invalid product status',
        code: 'CLA003',
        details: { status: accountProduct.status },
      });
    }

    if (!accountProduct.controlGlAccountId) {
      this.throwClientError({
        message: 'Loan account product is missing a control GL account mapping',
        code: 'CLA004',
      });
    }

    if (!accountProduct.incomeGlAccountId) {
      this.throwClientError({
        message: 'Loan account product is missing an income GL account mapping',
        code: 'CLA005',
      });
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

    const [customer] = await this.db
      .select({
        id: Customers.id,
        firstName: Customers.firstName,
        lastName: Customers.lastName,
        middleName: Customers.middleName,
        officeId: Customers.officeId,
      })
      .from(Customers)
      .where(
        and(
          eq(Customers.id, dto.customerId),
          eq(Customers.tenantId, tenantId),
          eq(Customers.status, CustomerStatus.Active),
          isNull(Customers.deletedAt),
        ),
      )
      .limit(1);

    if (!customer) {
      this.throwClientError({
        message: 'Invalid Customer',
        code: 'CLA006',
      });
    }

    if (isDefined<number>(officeId) && customer.officeId !== officeId) {
      this.throwClientError({
        message: 'Customer does not belong to the specified office',
        code: 'OFFICE_ACCESS_DENIED',
        httpStatus: HttpStatus.FORBIDDEN,
      });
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
          inArray(Accounts.id, linkedAccountIds),
          eq(Accounts.tenantId, user.tenantId!),
          eq(Accounts.customerId, String(customer.id)),
        ),
      });

      if (linkedAccounts.length !== linkedAccountIds.length) {
        this.throwClientError({
          message:
            'One or more linked accounts were not found or do not belong to this customer',
          code: 'CLA007',
        });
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
          tenantId,
          productId: dto.productId,
          productType: AccountProductType.Loan,
          customerId: String(customer.id),
          accountName,
          officeId: customer.officeId,
          userId,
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
      this.throwClientError({
        message: 'Failed to create loan account record',
        code: 'CLA008',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      });
    }

    return {
      message: 'Loan account created sucessfully',
      data: {
        accountId,
        accountNumber,
      },
    };
  }

  async getAccounts(query: GetAccountsQueryDto, user: PortalReqUser) {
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
    }

    const whereClause = and(...conditions);
    const totalCount = await this.accountRepo.count(whereClause);

    const rows = await this.db
      .select()
      .from(Accounts)
      .where(whereClause)
      .limit(limit)
      .offset(offset)
      .orderBy(desc(Accounts.createdAt));

    return plainToInstance(Object, {
      data: rows,
      meta: calculatePaginationMeta(totalCount, page, limit),
    });
  }

  async getSingleAccount(accountId: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const officeId = user.officeId;

    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, tenantId),
        isNull(Accounts.deletedAt),
      ),
    });

    if (!account) {
      throw {
        statusCode: HttpStatus.NOT_FOUND,
        message: 'Account not found',
        code: 'PACC001',
      };
    }

    if (isDefined<number>(officeId) && account.officeId !== officeId) {
      throw {
        statusCode: HttpStatus.FORBIDDEN,
        message: 'Account does not belong to the specified office',
        code: 'OFFICE_ACCESS_DENIED',
      };
    }

    const resolved = await this.gAccountService.resolveAccountDetailsWithConfig(
      {
        accountId,
        tenantId,
        officeId,
        account,
        tx: this.db,
      },
    );

    const availableBalance = await this.gAccountService.resolveAvailableBalance(
      {
        account,
        product: resolved.product,
        accountDetails: resolved.savingsDetails ?? resolved.loanDetails,
        tx: this.db,
      },
    );

    return {
      ...account,
      availableBalance: this.calc.toMajorStr(availableBalance, this.DP),
      bookBalance: this.calc.toMajorStr(account.bookBalance, this.DP),
      savingsDetails: resolved.savingsDetails,
      loanDetails: resolved.loanDetails,
    };
  }

  async updateAccount({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: UpdateAccountDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;
    const officeId = user.officeId;

    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, accountId),
        eq(Accounts.tenantId, tenantId),
        isNull(Accounts.deletedAt),
      ),
    });

    if (!account) {
      throw {
        statusCode: HttpStatus.NOT_FOUND,
        message: 'Account not found',
        code: 'UPC001',
      };
    }

    if (isDefined<number>(officeId) && account.officeId !== officeId) {
      throw {
        statusCode: HttpStatus.FORBIDDEN,
        message: 'Account does not belong to the specified office',
        code: 'OFFICE_ACCESS_DENIED',
      };
    }

    if (
      (dto.postNoDebit || dto.postNoCredit) &&
      !dto.restrictionReason &&
      !account.restrictionReason
    ) {
      throw {
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Restriction reason is required when placing PND or PNC',
        code: 'UPC002',
      };
    }

    await this.gAccountService.applyAccountUpdate(
      {
        account,
        patch: {
          ...(dto.status
            ? {
                approvedBy: user.sub,
                status: dto.status,
                activationDate: dto.activationDate
                  ? moment(dto.activationDate, DATE_FORMAT).toDate()
                  : new Date(),
              }
            : {
                accountName: dto.accountName,
                postNoCredit: dto.postNoCredit,
                postNoDebit: dto.postNoDebit,
                restrictionReason: dto.restrictionReason,
                reference: dto.reference,
              }),
        },
      },
      this.db,
    );

    return { message: 'Account updated successfully' };
  }

  async addLoopEntry({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: AddLoopEntryDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;

    await this.gAccountService.updateAccountMetadata(
      {
        accountId,
        tenantId,
        name: dto.name,
        value: dto.value,
        officeId: user.officeId,
      },
      this.db,
    );

    return {
      message: 'Account loop entry saved',
    };
  }
}
