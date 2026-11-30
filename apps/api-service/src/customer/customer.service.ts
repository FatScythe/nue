import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { plainToInstance } from 'class-transformer';
import { and, eq, ilike, isNull, or, SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import moment from 'moment';

import {
  AccountProductStatus,
  AccountProductType,
  AccountStatus,
  CustomerGender,
  CustomerRepository,
  CustomerStatus,
  CustomerType,
  GeneralLedgerRepository,
  GeneralLedgers,
  GlStatus,
} from '@libs/database';
import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import * as schema from '@libs/database/drizzle/schemas';
import {
  AccountProducts,
  Accounts,
  Customers,
  Offices,
  SavingsDetails,
  Users,
} from '@libs/database/drizzle/schemas';
import {
  calculatePaginationMeta,
  Calculator,
  CoreReqUser,
  DATE_FORMAT,
} from '@libs/common';
import { GAccountService } from '@libs/modules';

import { AccountService } from '../account/account.service';
import { ApiErrorCode } from '../common/enums';
import { ApiException } from '../common/exception';
import {
  AccountResponseDto,
  CreateCustomerDto,
  CreateCustomerRespDto,
  GetCustomersQueryDto,
  GetCustomerWithAccountsResponseDto,
  GetSingleCustomerResponseDto,
  PaginatedCustomersResponseDto,
} from './dto';

@Injectable()
export class CustomerService {
  private readonly DP = 2;

  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: NodePgDatabase<typeof schema>,
    private readonly customerRepo: CustomerRepository,
    private readonly generalLedgerRepo: GeneralLedgerRepository,
    private readonly accountService: AccountService,
    private readonly calc: Calculator,
    private readonly gAccountService: GAccountService,
  ) {}

  async createCustomer(
    dto: CreateCustomerDto,
    user: CoreReqUser,
  ): Promise<CreateCustomerRespDto> {
    const dbClient = this.db;
    const tenantId = user.tenantId!;

    // we check if the office belongs to the tenant...
    const office = await dbClient.query.Offices.findFirst({
      where: and(eq(Offices.id, dto.officeId), eq(Offices.tenantId, tenantId)),
      columns: { id: true },
    });

    if (!office) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'invalid office identifier',
        { error_code: 'CC0001' },
      );
    }

    const normalizedEmailAddress = dto.emailAddress?.trim()?.toLowerCase();
    const customerExist = await this.customerRepo.exists(
      and(
        eq(Customers.emailAddress, normalizedEmailAddress),
        eq(Customers.tenantId, tenantId),
      ),
    );

    if (customerExist)
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'customer with email already exist',
        { error_code: 'CC0004' },
      );

    let customerId: string | null = null;
    let savingsId: string | null = null;

    /*
     * the req. might need us to create a savings account
     * w/ the customer creation, so we follow the all or nothing strategy (atomicity)
     */

    await dbClient.transaction(async (tx) => {
      // create customer...
      const customer = await this.customerRepo.create(
        {
          tenantId,
          officeId: dto.officeId,
          createdBy: user.id,
          emailAddress: normalizedEmailAddress,
          phoneNumber: dto.phoneNumber,
          street: dto.street,
          state: dto.state,
          city: dto.city,
          country: dto.country,
          type: dto.type,
          tier: dto.tierLevel,
          ...(dto.externalId && { externalId: dto.externalId }),
          ...(dto.activateCustomer && { status: CustomerStatus.Active }),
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

      if (!customer)
        throw new ApiException(
          ApiErrorCode.InternalServerError,
          'unable to create customer',
          { error_code: 'CC0005' },
          HttpStatus.INTERNAL_SERVER_ERROR,
        );

      customerId = customer.id;

      if (dto.createSavingsAccount && dto.savingsAccountProductId) {
        const openingBalanceGlCode = dto.cashGlCode;
        let cashGlId: string | null = null;

        if (openingBalanceGlCode) {
          const glAccount = await this.generalLedgerRepo.findOne({
            where: and(
              eq(GeneralLedgers.code, openingBalanceGlCode),
              eq(GeneralLedgers.tenantId, tenantId),
              isNull(GeneralLedgers.deletedAt),
            ),
            selectFn: (glTable) => ({
              id: glTable.id,
              code: glTable.code,
              status: glTable.status,
            }),
          });

          cashGlId = glAccount?.id || null;

          if (glAccount && glAccount.status !== GlStatus.Active)
            throw new ApiException(
              ApiErrorCode.BadRequest,
              'inactive opening balance gl',
              {
                error_code: 'CC0008',
              },
            );
        }

        if (openingBalanceGlCode) {
          if (!cashGlId)
            throw new ApiException(
              ApiErrorCode.BadRequest,
              'invalid opening balance gl code',
              {
                error_code: 'CC0009',
              },
            );
        }

        const effectiveAccountName =
          customer.type === CustomerType.Individual
            ? `${customer.firstName} ${customer.lastName}`.trim()
            : customer.businessName!;

        const savingsProduct = await dbClient.query.AccountProducts.findFirst({
          where: and(
            eq(AccountProducts.id, dto.savingsAccountProductId),
            eq(AccountProducts.tenantId, tenantId),
          ),
        });

        if (!savingsProduct) {
          throw new ApiException(
            ApiErrorCode.BadRequest,
            'invalid account product id',
            { error_code: 'CC0010' },
          );
        }

        if (savingsProduct.type !== AccountProductType.Savings) {
          throw new ApiException(
            ApiErrorCode.BadRequest,
            'selected product is not a savings account product',
            { error_code: 'CC0011' },
          );
        }

        if (savingsProduct.status !== AccountProductStatus.Active) {
          throw new ApiException(
            ApiErrorCode.BadRequest,
            'selected savings product is not active',
            { error_code: 'CC0012' },
          );
        }

        if (!savingsProduct.controlGlAccountId) {
          throw new ApiException(
            ApiErrorCode.InternalServerError,
            'account product is missing a control GL account mapping',
            { error_code: 'CC0013' },
          );
        }

        const savingsDetailsInput = {
          withdrawalCountThisMonth: 0,
          feeIncomeGlAccountId: null,
          targetAmount: null,
          targetDate: null,
          lockPeriodEnd: null,
        };

        const accountResult = await this.accountService.createAccountRecord(
          {
            customerId: customer.id,
            productId: dto.savingsAccountProductId,
            productType: AccountProductType.Savings,
            accountName: effectiveAccountName,
            openingBalanceMajor: dto.openingBalance || '0',
            openingCashGlId: cashGlId,
            officeId: dto.officeId,
            userId: user.id,
            tenantId,
            ...(savingsProduct ? { product: savingsProduct } : {}),
            savingsDetailsInput,
            ...(dto.createdDate && {
              createdAt: moment(dto.createdDate).toDate(),
            }),
            ...(dto.activateCustomer && { status: AccountStatus.Active }),
          },
          tx,
        );

        if (!accountResult.savingsDetails) {
          await tx.insert(SavingsDetails).values({
            accountId: accountResult.accountId,
            tenantId: user.tenantId!,
            ...savingsDetailsInput,
          });
        }

        savingsId = accountResult.accountId;
      }
    });

    if (!customerId)
      throw new ApiException(
        ApiErrorCode.InternalServerError,
        'unable to create customer',
        { error_code: 'CC0014' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

    return plainToInstance(CreateCustomerRespDto, {
      customerId,
      ...(savingsId ? { savingsId } : {}),
    });
  }

  async getCustomers(dto: GetCustomersQueryDto, user: CoreReqUser) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 10;
    const offset = (page - 1) * limit;

    const conditions: (SQL | undefined)[] = [
      eq(Customers.tenantId, user.tenantId!),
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

  async getCustomerWithAccounts(customerId: string, user: CoreReqUser) {
    const rows = await this.customerRepo.findAll({
      where: and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, user.tenantId!),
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
            account: {
              id: row.account.id,
              type: row.account.type,
              status: row.account.status,
              tenantId: row.account.tenantId,
              productId: row.account.productId,
              bookBalance: row.account.bookBalance,
              lienAmount: row.account.lienAmount,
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

  async getSingleCustomer(customerId: string, user: CoreReqUser) {
    const customer = await this.customerRepo.findOne({
      where: and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, user.tenantId!),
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
}
