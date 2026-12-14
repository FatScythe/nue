import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, ilike, isNull, or, SQL } from 'drizzle-orm';
import moment from 'moment';

import {
  AccountProducts,
  AccountProductStatus,
  AccountProductType,
  AccountStatus,
  CustomerGender,
  CustomerRepository,
  Customers,
  CustomerStatus,
  CustomerType,
  GeneralLedgers,
  GlStatus,
  Users,
} from '@libs/database';
import {
  calculatePaginationMeta,
  DATE_FORMAT,
  PortalReqUser,
} from '@libs/common';
import {
  AddCustomerLoopEntryDto,
  CreateCustomerDto,
  GetCustomersQueryDto,
  UpdateCustomerDto,
} from '@libs/common/dto';
import { GAccountService, GCustomerService } from '@libs/modules';

import { AccountingService } from '../accounting/accounting.service';
import { ClientException } from '../common/exceptions';

@Injectable()
export class CustomerService {
  constructor(
    private readonly customerRepo: CustomerRepository,
    private readonly gCustomerService: GCustomerService,
    private readonly gAccountService: GAccountService,
    private readonly accountingService: AccountingService,
  ) {}

  private get db() {
    return this.customerRepo.dbClient;
  }

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'CTS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }

  async createCustomer({
    dto,
    user,
    requestPath,
    idempotencyKey,
  }: {
    dto: CreateCustomerDto;
    user: PortalReqUser;
    requestPath: string;
    idempotencyKey?: string;
  }) {
    const dbClient = this.db;
    const tenantId = user.tenantId!;
    const userId = user.sub;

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
            : CustomerStatus.PendingApproval, // TODO: Future update will be based on customer.approval permission to either be pendingapproval or pendingverification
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
            this.throwClientError({
              message: 'Invalid opening balance gl code',
              code: 'CC001',
              details: {
                cashGlCode: dto.cashGlCode,
              },
            });
          }

          if (glAccount.status !== GlStatus.Active) {
            this.throwClientError({
              message: 'Inactive opening balance gl',
              code: 'CC002',
            });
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
          this.throwClientError({
            message: 'Invalid account product id',
            code: 'CC003',
          });
        }

        if (savingsProduct.type !== AccountProductType.Savings) {
          this.throwClientError({
            message: 'Selected product is not a savings account product',
            code: 'CC004',
          });
        }

        if (savingsProduct.status !== AccountProductStatus.Active) {
          this.throwClientError({
            message: 'Selected savings product is not active',
            code: 'CC005',
          });
        }

        if (!savingsProduct.controlGlAccountId) {
          this.throwClientError({
            message: 'Account product is missing a control GL account mapping',
            code: 'CC006',
            httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
          });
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
            officeId: dto.officeId ?? user.officeId ?? createdCustomer.officeId,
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
              : AccountStatus.PendingApproval, // TODO: Future update will be based on customer.approval permission to either be pendingapproval or pendingverification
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
              officeId: Number(account.officeId),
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
      this.throwClientError({
        message: 'Unable to create customer, please try again later',
        code: 'CC007',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      });
    }

    return {
      message: 'Created customer sucessfully',
      data: {
        customerId,
        ...(savingsId ? { savingsId } : {}),
      },
    };
  }

  async getCustomers(dto: GetCustomersQueryDto, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 10;
    const offset = (page - 1) * limit;

    const conditions: (SQL | undefined)[] = [
      eq(Customers.tenantId, tenantId),
      isNull(Customers.deletedAt),
    ];

    if (dto.type) {
      conditions.push(eq(Customers.type, dto.type));
    }

    if (dto.status) {
      conditions.push(eq(Customers.status, dto.status));
    }

    if (dto.search) {
      const searchPattern = `%${dto.search.trim()}%`;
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

    const rows = await this.db
      .select({
        id: Customers.id,
        emailAddress: Customers.emailAddress,
        firstName: Customers.firstName,
        lastName: Customers.lastName,
        middleName: Customers.middleName,
        businessName: Customers.businessName,
        phoneNumber: Customers.phoneNumber,
        type: Customers.type,
        tier: Customers.tier,
        status: Customers.status,
        officeId: Customers.officeId,
        createdAt: Customers.createdAt,
      })
      .from(Customers)
      .where(whereClause)
      .limit(limit)
      .offset(offset);

    const totalCount = await this.customerRepo.count(whereClause);

    const data = rows.map((customer) => ({
      ...customer,
      firstName: customer.firstName ?? undefined,
      lastName: customer.lastName ?? undefined,
      middleName: customer.middleName ?? undefined,
      businessName: customer.businessName ?? undefined,
      createdAt: customer.createdAt
        ? moment(customer.createdAt).format(DATE_FORMAT)
        : undefined,
    }));

    return {
      data,
      meta: calculatePaginationMeta(totalCount, page, limit),
    };
  }

  async getSingleCustomer(customerId: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const [customer] = await this.db
      .select({
        id: Customers.id,
        emailAddress: Customers.emailAddress,
        firstName: Customers.firstName,
        lastName: Customers.lastName,
        middleName: Customers.middleName,
        dateOfBirth: Customers.dateOfBirth,
        businessName: Customers.businessName,
        dateOfIncorporation: Customers.dateOfIncorporation,
        phoneNumber: Customers.phoneNumber,
        type: Customers.type,
        tier: Customers.tier,
        status: Customers.status,
        street: Customers.street,
        city: Customers.city,
        state: Customers.state,
        country: Customers.country,
        metadata: Customers.metadata,
        createdAt: Customers.createdAt,
        createdBy: {
          id: Users.id,
          firstName: Users.firstName,
          lastName: Users.lastName,
          emailAddress: Users.emailAddress,
        },
      })
      .from(Customers)
      .leftJoin(Users, eq(Customers.createdBy, Users.id))
      .where(
        and(
          eq(Customers.id, customerId),
          eq(Customers.tenantId, tenantId),
          isNull(Customers.deletedAt),
        ),
      )
      .limit(1);

    if (!customer) {
      this.throwClientError({
        message: `Customer ${customerId} not found`,
        code: 'GSC001',
        details: { customerId },
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    return {
      ...customer,
      firstName: customer.firstName ?? undefined,
      lastName: customer.lastName ?? undefined,
      middleName: customer.middleName ?? undefined,
      businessName: customer.businessName ?? undefined,
      dateOfBirth: customer.dateOfBirth
        ? moment(customer.dateOfBirth).format(DATE_FORMAT)
        : undefined,
      dateOfIncorporation:
        customer.type === CustomerType.Corporate && customer.dateOfIncorporation
          ? moment(customer.dateOfIncorporation).format(DATE_FORMAT)
          : undefined,
    };
  }

  async activateCustomer(customerId: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    await this.gCustomerService.activateCustomerRecord(
      {
        customerId,
        tenantId,
        approvedBy: user.sub,
        officeId: user.officeId,
      },
      this.db,
    );

    return {
      message: 'customer activated successfully',
    };
  }

  async updateCustomer({
    customerId,
    dto,
    user,
  }: {
    customerId: string;
    dto: UpdateCustomerDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;

    await this.gCustomerService.updateCustomerRecord(
      {
        customerId,
        tenantId,
        officeId: user.officeId,
        ...dto,
      },
      this.db,
    );

    return {
      message: 'Customer updated successfully',
    };
  }

  async addLoopEntry({
    customerId,
    dto,
    user,
  }: {
    customerId: string;
    dto: AddCustomerLoopEntryDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;

    await this.gCustomerService.upsertLoopEntry(
      {
        customerId,
        tenantId,
        name: dto.name,
        value: dto.value,
        isKyc: dto.isKyc,
        officeId: user.officeId,
      },
      this.db,
    );

    return {
      message: 'Customer loop entry saved',
    };
  }
}
