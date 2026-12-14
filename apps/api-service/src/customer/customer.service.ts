import { HttpStatus, Injectable } from '@nestjs/common';

import { plainToInstance } from 'class-transformer';
import { and, eq, ilike, isNull, or, SQL } from 'drizzle-orm';
import moment from 'moment';

import {
  AccountProductStatus,
  AccountProductType,
  AccountStatus,
  CustomerGender,
  CustomerRepository,
  CustomerStatus,
  CustomerType,
  GeneralLedgers,
  GlStatus,
  RedisService,
} from '@libs/database';
import {
  AccountProducts,
  Accounts,
  Customers,
  Users,
} from '@libs/database/drizzle/schemas';
import {
  ApiReqUser,
  calculatePaginationMeta,
  Calculator,
  DATE_FORMAT,
  isDefined,
} from '@libs/common';
import {
  ChangeCustomerTierDto,
  CreateCustomerDto,
  GetCustomersQueryDto,
  UpdateCustomerDto,
} from '@libs/common/dto';
import { GAccountService, GCustomerService, GKycService } from '@libs/modules';

import { AccountingService } from '../accounting/accounting.service';
import { GenericRespDto } from '../common/dto';
import { ApiErrorCode } from '../common/enums';
import { ApiException } from '../common/exception';
import {
  AccountResponseDto,
  ActivateCustomerResponseDto,
  CreateCustomerRespDto,
  GetCustomerWithAccountsResponseDto,
  GetSingleCustomerResponseDto,
  PaginatedCustomersResponseDto,
} from './dto';

@Injectable()
export class CustomerService {
  private readonly DP = 2;

  constructor(
    private readonly customerRepo: CustomerRepository,
    private readonly calc: Calculator,
    private readonly gAccountService: GAccountService,
    private readonly gCustomerService: GCustomerService,
    private readonly accountingService: AccountingService,
    private readonly gKycService: GKycService,
    private readonly redisService: RedisService,
  ) {}

  private get db() {
    return this.customerRepo.dbClient;
  }

  async createCustomer({
    dto,
    user,
    requestPath,
    idempotencyKey,
  }: {
    dto: CreateCustomerDto;
    user: ApiReqUser;
    requestPath: string;
    idempotencyKey?: string;
  }): Promise<CreateCustomerRespDto> {
    const dbClient = this.db;
    const tenantId = user.tenantId!;
    const userId = user.id;

    let customerId: string | null = null;
    let savingsId: string | null = null;

    /*
     * customer and optional initial savings account must succeed or fail together...
     */
    await dbClient.transaction(async (tx) => {
      const txClient = tx;

      const createdCustomer = await this.gCustomerService.createCustomerRecord(
        {
          tenantId,
          officeId: dto.officeId ?? null,
          userId,
          userOfficeId: user.officeId,
          emailAddress: dto.emailAddress,
          phoneNumber: dto.phoneNumber,
          street: dto.street,
          state: dto.state,
          city: dto.city,
          country: dto.country,
          type: dto.type,
          tier: dto.tierLevel,
          status: dto.activateCustomer
            ? CustomerStatus.Active
            : CustomerStatus.PendingVerification,
          ...(dto.externalId && { externalId: dto.externalId }),
          ...(dto.createdDate && {
            createdAt: moment(dto.createdDate).toDate(),
          }),
          ...(dto.type === CustomerType.Individual && {
            firstName: dto.firstName,
            lastName: dto.lastName,
            middleName: dto.middleName || null,
            gender: dto.gender,
            dateOfBirth: dto.dateOfBirth,
          }),
          ...(dto.type === CustomerType.Corporate && {
            businessName: dto.businessName,
            dateOfIncorporation: dto.dateOfIncorporation,
            gender: CustomerGender.Nil,
          }),
        },
        tx,
      );

      customerId = createdCustomer.id;

      if (dto.createSavingsAccount && dto.savingsAccountProductId) {
        let cashGlId: string | null = null;

        if (dto.cashGlCode) {
          const [glAccount] = await txClient
            .select({
              id: GeneralLedgers.id,
              code: GeneralLedgers.code,
              status: GeneralLedgers.status,
            })
            .from(GeneralLedgers)
            .where(
              and(
                eq(GeneralLedgers.code, dto.cashGlCode),
                eq(GeneralLedgers.tenantId, tenantId),
                isNull(GeneralLedgers.deletedAt),
              ),
            )
            .limit(1);

          if (!glAccount) {
            throw new ApiException(
              ApiErrorCode.BadRequest,
              'invalid opening balance gl code',
              { error_code: 'CC001' },
            );
          }

          if (glAccount.status !== GlStatus.Active) {
            throw new ApiException(
              ApiErrorCode.BadRequest,
              'inactive opening balance gl',
              { error_code: 'CC002' },
            );
          }

          cashGlId = glAccount.id;
        }

        const [savingsProduct] = await txClient
          .select()
          .from(AccountProducts)
          .where(
            and(
              eq(AccountProducts.id, dto.savingsAccountProductId),
              eq(AccountProducts.tenantId, tenantId),
            ),
          )
          .limit(1);

        if (!savingsProduct) {
          throw new ApiException(
            ApiErrorCode.BadRequest,
            'invalid account product id',
            { error_code: 'CC003' },
          );
        }

        if (savingsProduct.type !== AccountProductType.Savings) {
          throw new ApiException(
            ApiErrorCode.BadRequest,
            'account product is not a savings product',
            { error_code: 'CC004' },
          );
        }

        if (savingsProduct.status !== AccountProductStatus.Active) {
          throw new ApiException(
            ApiErrorCode.BadRequest,
            'savings product is not active',
            { error_code: 'CC005' },
          );
        }

        if (!savingsProduct.controlGlAccountId) {
          throw new ApiException(
            ApiErrorCode.InternalServerError,
            'account product is missing a control GL account mapping',
            { error_code: 'CC006' },
          );
        }

        const effectiveAccountName =
          createdCustomer.type === CustomerType.Individual
            ? `${createdCustomer.firstName ?? ''} ${createdCustomer.lastName ?? ''}`.trim()
            : createdCustomer.businessName!;

        const savingsDetailsInput = {
          withdrawalCountThisMonth: 0,
          feeIncomeGlAccountId: null,
          targetAmount: null,
          targetDate: null,
          lockPeriodEnd: null,
        };

        const {
          account,
          accountNumber,
          accountProduct,
          savingsDetails,
          hasOpeningBalance,
          openingCashGlId,
          openingBalanceMajor,
          openingBalanceReference,
          transactionDate,
        } = await this.gAccountService.createAccountRecord(
          {
            customerId: createdCustomer.id,
            productId: dto.savingsAccountProductId,
            productType: AccountProductType.Savings,
            accountName: effectiveAccountName,
            openingBalanceMajor: dto.openingBalance || '0',
            openingCashGlId: cashGlId,
            officeId: createdCustomer.officeId,
            userId,
            userOfficeId: user.officeId,
            tenantId,
            isProductChecked: true,
            product: savingsProduct,
            savingsDetailsInput,
            ...(dto.createdDate && {
              createdAt: moment(dto.createdDate).toDate(),
            }),
            status: dto.activateCustomer
              ? AccountStatus.Active
              : AccountStatus.Pending,
          },
          tx,
        );

        if (hasOpeningBalance && openingCashGlId) {
          const resolvedDetails = [...(savingsDetails ? [savingsDetails] : [])];

          // handle opening balance posting via multi-leg ledger transfer...
          await this.accountingService.postMultiLegTransfer(
            {
              comments: `Initial opening balance deposit for account ${accountNumber}`,
              credits: [
                {
                  accountId: account.id,
                  amountMajor: openingBalanceMajor!,
                },
              ],
              debits: [
                {
                  glAccountId: openingCashGlId,
                  amountMajor: openingBalanceMajor!,
                },
              ],
              referenceNumber: openingBalanceReference,
              transactionDate: moment(transactionDate).format(DATE_FORMAT),
            },
            {
              officeId: Number(createdCustomer.officeId ?? account.officeId),
              tenantId: tenantId,
              userId,
              requestPath,
              idempotencyKey,
              ...(accountProduct ? { accountProducts: [accountProduct] } : {}),
              ...(resolvedDetails.length > 0
                ? { accountDetails: resolvedDetails }
                : {}),
            },
            dbClient,
          );
        }

        savingsId = account.id;
      }
    });

    if (!customerId) {
      throw new ApiException(
        ApiErrorCode.InternalServerError,
        'unable to create customer',
        { error_code: 'CC007' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    return plainToInstance(CreateCustomerRespDto, {
      customerId,
      ...(savingsId ? { savingsId } : {}),
    });
  }

  async getCustomers(dto: GetCustomersQueryDto, user: ApiReqUser) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 10;
    const offset = (page - 1) * limit;
    const officeId = user.officeId;

    const conditions: (SQL | undefined)[] = [
      eq(Customers.tenantId, user.tenantId!),
      ...(isDefined<number>(officeId)
        ? [eq(Customers.officeId, officeId)]
        : []),
      isNull(Customers.deletedAt),
      isNull(Customers.deletedAt),
    ];

    if (dto.type) {
      conditions.push(eq(Customers.type, dto.type));
    }

    if (dto.status) {
      conditions.push(eq(Customers.status, dto.status));
    }

    if (dto.search) {
      const searchPattern = `%${dto.search}%`;
      conditions.push(
        or(
          ilike(Customers.emailAddress, searchPattern),
          ilike(Customers.firstName, searchPattern),
          ilike(Customers.lastName, searchPattern),
          ilike(Customers.businessName, searchPattern),
          ilike(Customers.phoneNumber, searchPattern),
        ),
      );
    }

    const whereClause = and(...conditions);

    const customerRecords = await this.customerRepo.findAll({
      where: whereClause,
      limit,
      offset,
    });

    const totalCount = await this.customerRepo.count(whereClause);

    const formattedCustomers = customerRecords.map((customer) => ({
      ...customer,
      firstName: customer.firstName ?? undefined,
      lastName: customer.lastName ?? undefined,
      businessName: customer.businessName ?? undefined,
      dateOfBirth: customer.dateOfBirth
        ? moment(customer.dateOfBirth).format(DATE_FORMAT)
        : undefined,
      dateOfIncorporation: customer.dateOfIncorporation
        ? moment(customer.dateOfIncorporation).format(DATE_FORMAT)
        : undefined,
    }));

    const meta = calculatePaginationMeta(totalCount, page, limit);

    return plainToInstance(PaginatedCustomersResponseDto, {
      data: formattedCustomers,
      meta,
    });
  }

  async getCustomerWithAccounts(customerId: string, user: ApiReqUser) {
    const officeId = user.officeId;

    const rows = await this.customerRepo.findAll({
      where: and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, user.tenantId!),
        isNull(Customers.deletedAt),
        isNull(Customers.deletedAt),
      ),
      selectFn: (table) => ({
        customer: {
          id: table.id,
          emailAddress: table.emailAddress,
          firstName: table.firstName,
          lastName: table.lastName,
          status: table.status,
          dateOfBirth: table.dateOfBirth,
          phoneNumber: table.phoneNumber,
          gender: table.gender,
          type: table.type,
          businessName: table.businessName,
          dateOfIncorporation: table.dateOfIncorporation,
          street: table.street,
          state: table.state,
          city: table.city,
          country: table.country,
          officeId: table.officeId,
        },
        account: {
          id: Accounts.id,
          tenantId: Accounts.tenantId,
          productId: Accounts.productId,
          accountNumber: Accounts.accountNumber,
          accountName: Accounts.accountName,
          status: Accounts.status,
          type: Accounts.type,
          bookBalance: Accounts.bookBalance,
          lienAmount: Accounts.lienAmount,
        },
      }),
      joinFn: (query) =>
        query.leftJoin(
          Accounts,
          and(
            eq(Customers.id, Accounts.customerId),
            isNull(Accounts.deletedAt),
          ),
        ),
    });

    if (!rows || rows.length === 0) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'invalid customer',
        { error_code: 'GCA001' },
        HttpStatus.BAD_REQUEST,
      );
    }

    const firstCustomer = rows[0]?.customer;

    if (isDefined<number>(officeId) && firstCustomer.officeId !== officeId) {
      throw new ApiException(
        ApiErrorCode.AccessForbidden,
        'customer does not belong to the specified office',
        {
          error_code: 'OFFICE_ACCESS_DENIED',
        },
      );
    }

    const tenantId = user.tenantId!;

    // resolve account details, product config, and available balance for each linked account...
    const resolvedRows = await Promise.all(
      rows.map(async (row) => {
        if (!row.account?.id || !row.account.type) {
          return {
            ...row,
            resolvedAccount: null,
          };
        }

        const { product, loanDetails, savingsDetails } =
          await this.gAccountService.resolveAccountDetailsWithConfig({
            accountId: row.account.id,
            tenantId,
            officeId,
            account: {
              id: row.account.id,
              type: row.account.type,
              status: row.account.status,
              tenantId: row.account.tenantId,
              productId: row.account.productId,
              bookBalance: row.account.bookBalance,
              lienAmount: row.account.lienAmount,
              officeId: firstCustomer.officeId,
            },
            tx: this.db,
          });

        const availableBalance =
          await this.gAccountService.resolveAvailableBalance({
            account: {
              id: row.account.id,
              tenantId: row.account.tenantId ?? tenantId,
              type: row.account.type,
              productId: row.account.productId,
              bookBalance: row.account.bookBalance,
              lienAmount: row.account.lienAmount,
            },
            product,
            accountDetails: savingsDetails ?? loanDetails,
            tx: this.db,
          });

        return {
          ...row,
          resolvedAccount: {
            ...row.account,
            availableBalance: this.calc.toMajorStr(availableBalance, this.DP),
            bookBalance: this.calc.toMajorStr(row.account.bookBalance, this.DP),
            savingsDetails,
            loanDetails,
          } as AccountResponseDto,
        };
      }),
    );

    const result =
      resolvedRows.reduce<GetCustomerWithAccountsResponseDto | null>(
        (acc, row) => {
          const formattedDateOfBirth = row.customer.dateOfBirth
            ? moment(row.customer.dateOfBirth).format(DATE_FORMAT)
            : undefined;

          const formattedDateOfIncorporation = row.customer.dateOfIncorporation
            ? moment(row.customer.dateOfIncorporation).format(DATE_FORMAT)
            : undefined;

          const account = row.resolvedAccount;

          if (!acc) {
            return {
              ...row.customer,
              firstName: row.customer.firstName ?? undefined,
              lastName: row.customer.lastName ?? undefined,
              businessName: row.customer.businessName ?? undefined,
              dateOfBirth: formattedDateOfBirth,
              dateOfIncorporation: formattedDateOfIncorporation,
              accounts: account ? [account] : [],
            };
          }

          if (account && acc.accounts) {
            acc.accounts.push(account);
          }

          return acc;
        },
        null,
      );

    return plainToInstance(GetCustomerWithAccountsResponseDto, result);
  }

  async getSingleCustomer(customerId: string, user: ApiReqUser) {
    const officeId = user.officeId;

    const customer = await this.customerRepo.findOne({
      where: and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, user.tenantId!),
        isNull(Customers.deletedAt),
        isNull(Customers.deletedAt),
      ),
      selectFn: (table) => ({
        id: table.id,
        emailAddress: table.emailAddress,
        firstName: table.firstName,
        lastName: table.lastName,
        businessName: table.businessName,
        dateOfBirth: table.dateOfBirth,
        dateOfIncorporation: table.dateOfIncorporation,
        status: table.status,
        type: table.type,
        createdAt: table.createdAt,
        street: table.street,
        state: table.state,
        city: table.city,
        country: table.country,
        officeId: table.officeId,
        createdBy: {
          id: Users.id,
          firstName: Users.firstName,
          lastName: Users.lastName,
          emailAddress: Users.emailAddress,
        },
      }),
      joinFn: (query) =>
        query.leftJoin(Users, eq(Customers.createdBy, Users.id)),
    });

    if (!customer)
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'invalid customer',
        { error_code: 'GSC001' },
        HttpStatus.BAD_REQUEST,
      );

    if (isDefined<number>(officeId) && customer.officeId !== officeId) {
      throw new ApiException(
        ApiErrorCode.AccessForbidden,
        'customer does not belong to the specified office',
        {
          error_code: 'OFFICE_ACCESS_DENIED',
        },
      );
    }

    const customerResp = {
      id: customer.id,
      emailAddress: customer.emailAddress,
      type: customer.type,
      ...(customer.type === CustomerType.Individual && {
        firstName: customer.firstName,
        lastName: customer.lastName,
        dateOfBirth: customer.dateOfBirth
          ? moment(customer.dateOfBirth).format(DATE_FORMAT)
          : undefined,
      }),
      ...(customer.type === CustomerType.Corporate && {
        businessName: customer.businessName,
        dateOfIncorporation: customer.dateOfIncorporation
          ? moment(customer.dateOfIncorporation).format(DATE_FORMAT)
          : undefined,
      }),
      status: customer.status,
      street: customer.street,
      state: customer.state,
      city: customer.city,
      country: customer.country,
      createdAt: customer.createdAt,
      createdBy: customer.createdBy,
    };

    return plainToInstance(GetSingleCustomerResponseDto, customerResp);
  }

  async updateCustomer({
    customerId,
    dto,
    user,
  }: {
    customerId: string;
    dto: UpdateCustomerDto;
    user: ApiReqUser;
  }) {
    const tenantId = user.tenantId!;

    await this.gCustomerService.updateCustomerRecord(
      {
        customerId,
        tenantId,
        officeId: user.officeId,
        firstName: dto.firstName,
        lastName: dto.lastName,
        middleName: dto.middleName,
        dateOfBirth: dto.dateOfBirth,
        gender: dto.gender,
        businessName: dto.businessName,
        dateOfIncorporation: dto.dateOfIncorporation,
        phoneNumber: dto.phoneNumber,
        street: dto.street,
        state: dto.state,
        city: dto.city,
        country: dto.country,
        externalId: dto.externalId,
      },
      this.db,
    );

    return plainToInstance(GenericRespDto, {
      message: 'customer profile updated successfully',
    });
  }

  async activateCustomer(
    customerId: string,
    user: ApiReqUser,
  ): Promise<ActivateCustomerResponseDto> {
    const tenantId = user.tenantId!;

    await this.gCustomerService.activateCustomerRecord(
      {
        customerId,
        tenantId,
        officeId: user.officeId,
        approvedBy: user.id,
      },
      this.db,
    );

    return plainToInstance(ActivateCustomerResponseDto, {
      message: 'customer activated successfully',
    });
  }

  async upgradeCustomerTier({
    customerId,
    dto,
    user,
  }: {
    customerId: string;
    dto: ChangeCustomerTierDto;
    user: ApiReqUser;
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
      throw new ApiException(
        ApiErrorCode.BadRequest,
        `Customer ${customerId} not found`,
        {
          error_code: 'UTC001',
        },
      );
    }

    const skipValidation = Boolean(dto.skipKycValidation);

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
        officeId: user.officeId,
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
    user: ApiReqUser;
  }) {
    await this.gCustomerService.downgradeCustomerTier(
      {
        customerId,
        tenantId: user.tenantId!,
        targetTier: dto.targetTier,
        officeId: user.officeId,
      },
      this.db,
    );

    return {
      message: `Customer downgraded to tier ${dto.targetTier}`,
    };
  }
}
