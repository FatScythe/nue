import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, isNull, ne } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';

import {
  Customers,
  CustomerStatus,
  CustomerTier,
  CustomerType,
  DbClient,
  DBTransaction,
  extractPgError,
  IDX_UNIQUE_CUSTOMERS_EMAIL_TENANT,
  IDX_UNIQUE_CUSTOMERS_EXTERNALID_TENANT,
  PgErrorCode,
} from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';
import { CoreException, isDefined } from '@libs/common';

import { TIER_RANK } from '../kyc/kyc.service';
import { GMiscService } from '../misc/misc.service';
import { GOfficeService } from '../office/office.service';

type CreateCustomerRecordInput = Omit<
  typeof Customers.$inferInsert,
  'id' | 'createdBy' | 'officeId'
> & {
  userId: typeof Customers.$inferSelect.createdBy;
  userOfficeId: number | null;
  officeId: typeof Customers.$inferSelect.officeId | null;
};

type UpdateCustomerRecordInput = {
  customerId: typeof Customers.$inferSelect.id;
  tenantId: typeof Customers.$inferSelect.tenantId;
  officeId: typeof Customers.$inferSelect.officeId | null;
} & Partial<
  Pick<
    typeof Customers.$inferSelect,
    | 'firstName'
    | 'lastName'
    | 'middleName'
    | 'dateOfBirth'
    | 'gender'
    | 'businessName'
    | 'dateOfIncorporation'
    | 'phoneNumber'
    | 'street'
    | 'state'
    | 'city'
    | 'country'
    | 'externalId'
  >
>;

export interface UpsertCustomerLoopEntryInput {
  customerId: string;
  tenantId: number;
  name: string;
  value: unknown;
  isKyc?: boolean;
  officeId: number | null;
}

export interface ActivateCustomerRecordInput {
  customerId: string;
  tenantId: number;
  officeId: number | null;
  approvedBy: string;
  activationDate?: Date;
}

export type CustomerRecord = Pick<
  typeof Customers.$inferSelect,
  'id' | 'tier' | 'officeId'
>;

export type ChangeCustomerTierInput = {
  tenantId: number;
  targetTier: CustomerTier;
  officeId?: number | null;
} & (
  | { customerId: string; customer?: never }
  | { customer: CustomerRecord; customerId?: never }
);

@Injectable()
export class GCustomerService {
  private readonly KNOWN_KYC_KEYS = new Set([
    'bvn',
    'nin',
    'tin',
    'rcNumber',
    'rc_number',
  ]);

  constructor(
    private readonly gOfficeService: GOfficeService,
    private readonly gMiscService: GMiscService,
  ) {}

  // centralize CoreException construction with fixed layer/module metadata...
  private throwError(data: {
    message: string;
    code?: string;
    httpStatus?: HttpStatus;
    details?: Record<string, unknown>;
  }): never {
    const { message, code, httpStatus, details } = data;
    throw new CoreException({
      code: code ?? 'GCS',
      message,
      layer: 'LIB',
      module: 'CUSTOMER',
      httpStatus: httpStatus ?? HttpStatus.BAD_REQUEST,
      details,
    });
  }

  /**
   * internal shared helper to strictly handle customer record creation.
   * does not create accounts; returns the persisted customer record...
   */
  async createCustomerRecord(
    data: CreateCustomerRecordInput,
    tx: DBTransaction,
  ) {
    const dbClient = tx;

    const normalizedEmail = data.emailAddress?.trim()?.toLowerCase();

    if (!normalizedEmail) {
      this.throwError({
        message: 'email address is required',
        code: 'INVALID_EMAIL_ADDRESS',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const resolvedOfficeId = await this.gOfficeService.resolveOfficeId(
      {
        requestedOfficeId: data.officeId,
        tenantId: data.tenantId,
        userId: data.userId,
        userOfficeId: data.userOfficeId,
      },
      tx,
      true,
    );

    const now = data.createdAt || new Date();
    let createdCustomer: typeof Customers.$inferSelect | undefined;

    try {
      const [inserted] = await dbClient
        .insert(Customers)
        .values({
          id: uuidv7(),
          tenantId: data.tenantId,
          officeId: resolvedOfficeId!,
          createdBy: data.userId,
          emailAddress: normalizedEmail,
          phoneNumber: data.phoneNumber,
          street: data.street,
          state: data.state,
          city: data.city,
          country: data.country,
          type: data.type,
          tier: data.tier ?? CustomerTier.TierZero,
          status: data.status ?? CustomerStatus.PendingApproval,
          ...(data.externalId && { externalId: data.externalId }),
          ...(data.metadata && { metadata: data.metadata }),
          ...(data.type === CustomerType.Individual && {
            firstName: data.firstName ?? null,
            lastName: data.lastName ?? null,
            middleName: data.middleName ?? null,
            dateOfBirth: data.dateOfBirth ?? null,
            ...(data.gender && { gender: data.gender }),
          }),
          ...(data.type === CustomerType.Corporate && {
            businessName: data.businessName ?? null,
            dateOfIncorporation: data.dateOfIncorporation ?? null,
          }),
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      createdCustomer = inserted;
    } catch (error) {
      const { pgCode, pgConstraint } = extractPgError(error);

      if (pgCode === PgErrorCode.UniqueViolation) {
        if (pgConstraint === IDX_UNIQUE_CUSTOMERS_EMAIL_TENANT) {
          this.throwError({
            message: 'customer with email already exist',
            code: 'DUPLICATE_CUSTOMER_EMAIL',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { emailAddress: normalizedEmail, pgConstraint },
          });
        }

        if (pgConstraint === IDX_UNIQUE_CUSTOMERS_EXTERNALID_TENANT) {
          this.throwError({
            message: 'customer with externalId already exist',
            code: 'DUPLICATE_CUSTOMER_EXTERNAL_ID',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { externalId: data.externalId, pgConstraint },
          });
        }

        this.throwError({
          message: 'duplicate customer record',
          code: 'DUPLICATE_CUSTOMER',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { pgConstraint },
        });
      }

      throw error;
    }

    if (!createdCustomer) {
      this.throwError({
        message: 'unable to create customer',
        code: 'INTERNAL_SERVER_ERROR',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      });
    }

    return createdCustomer;
  }

  /**
   * updates mutable profile/contact/address details on a customer.
   * intentionally excludes `status` (activation, type, sensitive fields and `tier` (handled via KYC)...
   */
  async updateCustomerRecord(data: UpdateCustomerRecordInput, tx: DbClient) {
    const dbClient = tx as unknown as NodePgDatabase<typeof schema>;

    const [existingCustomer] = await dbClient
      .select()
      .from(Customers)
      .where(
        and(
          eq(Customers.id, data.customerId),
          eq(Customers.tenantId, data.tenantId),
          ...(isDefined<number>(data.officeId)
            ? [eq(Customers.officeId, data.officeId)]
            : []),
          isNull(Customers.deletedAt),
        ),
      )
      .limit(1);

    if (!existingCustomer) {
      this.throwError({
        message: `Customer ${data.customerId} not found`,
        code: 'CUSTOMER_NOT_FOUND',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { customerId: data.customerId },
      });
    }

    if (data.externalId) {
      const [duplicateExternal] = await dbClient
        .select({ id: Customers.id })
        .from(Customers)
        .where(
          and(
            eq(Customers.externalId, data.externalId),
            eq(Customers.tenantId, data.tenantId),
            ne(Customers.id, data.customerId),
            isNull(Customers.deletedAt),
          ),
        )
        .limit(1);

      if (duplicateExternal) {
        this.throwError({
          message: 'customer with externalId already exist',
          code: 'DUPLICATE_CUSTOMER_EXTERNAL_ID',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { externalId: data.externalId },
        });
      }
    }

    const updatePayload: Partial<typeof Customers.$inferInsert> = {
      updatedAt: new Date(),
      ...(data.firstName !== undefined && { firstName: data.firstName }),
      ...(data.lastName !== undefined && { lastName: data.lastName }),
      ...(data.middleName !== undefined && { middleName: data.middleName }),
      ...(data.dateOfBirth !== undefined && { dateOfBirth: data.dateOfBirth }),
      ...(data.gender !== undefined &&
        data.gender !== null && {
          gender: data.gender,
        }),
      ...(data.businessName !== undefined && {
        businessName: data.businessName,
      }),
      ...(data.dateOfIncorporation !== undefined && {
        dateOfIncorporation: data.dateOfIncorporation,
      }),
      ...(data.phoneNumber !== undefined && { phoneNumber: data.phoneNumber }),
      ...(data.street !== undefined && { street: data.street }),
      ...(data.state !== undefined && { state: data.state }),
      ...(data.city !== undefined && { city: data.city }),
      ...(data.country !== undefined && { country: data.country }),
      ...(data.externalId !== undefined && { externalId: data.externalId }),
    };

    let updatedCustomer: typeof Customers.$inferSelect | undefined;

    try {
      const [updated] = await dbClient
        .update(Customers)
        .set(updatePayload)
        .where(
          and(
            eq(Customers.id, data.customerId),
            eq(Customers.tenantId, data.tenantId),
            isNull(Customers.deletedAt),
          ),
        )
        .returning();

      updatedCustomer = updated;
    } catch (error) {
      const { pgCode, pgConstraint } = extractPgError(error);

      if (pgCode === PgErrorCode.UniqueViolation) {
        if (pgConstraint === IDX_UNIQUE_CUSTOMERS_EXTERNALID_TENANT) {
          this.throwError({
            message: 'customer with externalId already exist',
            code: 'DUPLICATE_CUSTOMER_EXTERNAL_ID',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { externalId: data.externalId, pgConstraint },
          });
        }

        this.throwError({
          message: 'duplicate customer record',
          code: 'DUPLICATE_CUSTOMER',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { pgConstraint },
        });
      }

      throw error;
    }

    if (!updatedCustomer) {
      this.throwError({
        message: 'unable to update customer',
        code: 'CUSTOMER_UPDATE_FAILED',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      });
    }

    return updatedCustomer;
  }

  /**
   * Transitions a customer record to Active status and records who approved it.
   */
  async activateCustomerRecord(
    data: ActivateCustomerRecordInput,
    tx: DbClient,
  ) {
    const dbClient = tx as unknown as NodePgDatabase<typeof schema>;

    const [existingCustomer] = await dbClient
      .select({
        id: Customers.id,
        status: Customers.status,
      })
      .from(Customers)
      .where(
        and(
          eq(Customers.id, data.customerId),
          eq(Customers.tenantId, data.tenantId),
          ...(isDefined<number>(data.officeId)
            ? [eq(Customers.officeId, data.officeId)]
            : []),
          isNull(Customers.deletedAt),
          isNull(Customers.deletedAt),
        ),
      )
      .limit(1);

    if (!existingCustomer) {
      this.throwError({
        message: `Customer ${data.customerId} not found`,
        code: 'CUSTOMER_NOT_FOUND',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { customerId: data.customerId },
      });
    }

    if (existingCustomer.status === CustomerStatus.Active) {
      this.throwError({
        message: 'customer is already active',
        code: 'CUSTOMER_ALREADY_ACTIVE',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { customerId: data.customerId },
      });
    }

    if (
      [
        CustomerStatus.PendingApproval,
        CustomerStatus.PendingVerification,
      ].includes(existingCustomer.status)
    ) {
      this.throwError({
        message: 'customer status must be in a pending state to activate',
        code: 'INVALID_CUSTOMER_STATUS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: {
          customerId: data.customerId,
          status: existingCustomer.status,
        },
      });
    }

    const now = data.activationDate || new Date();

    const [updatedCustomer] = await dbClient
      .update(Customers)
      .set({
        status: CustomerStatus.Active,
        approvedBy: data.approvedBy,
        updatedAt: now,
      })
      .where(
        and(
          eq(Customers.id, data.customerId),
          eq(Customers.tenantId, data.tenantId),
          isNull(Customers.deletedAt),
        ),
      )
      .returning();

    if (!updatedCustomer) {
      this.throwError({
        message: 'unable to activate customer',
        code: 'CUSTOMER_ACTIVATION_FAILED',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      });
    }

    return updatedCustomer;
  }

  /**
   * Adds or updates a loop/KYC entry inside `Customers.metadata`.
   */
  async upsertLoopEntry(data: UpsertCustomerLoopEntryInput, tx: DbClient) {
    const updatedCustomer = await this.gMiscService.upsertLoopEntry(
      {
        name: data.name,
        recordId: data.customerId,
        target: 'customers',
        isKyc: data.isKyc,
        tenantId: data.tenantId,
        value: data.value,
        officeId: data.officeId,
      },
      tx,
    );

    return updatedCustomer;
  }

  private async changeCustomerTier(
    data: ChangeCustomerTierInput & { direction: 'upgrade' | 'downgrade' },
    tx: DbClient,
  ) {
    const dbClient = tx as unknown as NodePgDatabase<typeof schema>;

    let customer: CustomerRecord | undefined = data.customer;

    if (!data.customer) {
      const [found] = await dbClient
        .select()
        .from(Customers)
        .where(
          and(
            eq(Customers.id, data.customerId),
            eq(Customers.tenantId, data.tenantId),
            isNull(Customers.deletedAt),
          ),
        )
        .limit(1);

      customer = found;
    }

    if (!customer) {
      this.throwError({
        message: `Customer ${data.customerId} not found`,
        code: data.direction === 'upgrade' ? 'UCT001' : 'DCT001',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { customerId: data.customerId },
      });
    }

    if (
      isDefined<number>(data.officeId) &&
      customer.officeId !== data.officeId
    ) {
      this.throwError({
        message: 'Customer does not belong to the specified office',
        code: 'OFFICE_ACCESS_DENIED',
        httpStatus: HttpStatus.FORBIDDEN,
        details: { customerId: customer.id, officeId: data.officeId },
      });
    }

    const targetRank = TIER_RANK[data.targetTier];
    const currentRank = TIER_RANK[customer.tier];

    if (targetRank === undefined || currentRank === undefined) {
      this.throwError({
        message: `Invalid customer tier transition from ${customer.tier} to ${data.targetTier}`,
        code: 'INVALID_CUSTOMER_TIER',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { currentTier: customer.tier, targetTier: data.targetTier },
      });
    }

    if (data.direction === 'upgrade' && targetRank <= currentRank) {
      this.throwError({
        message: `Target tier ${data.targetTier} must be higher than current tier ${customer.tier}`,
        code: data.direction === 'upgrade' ? 'UCT002' : 'DCT002',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { targetTier: data.targetTier, currentTier: customer.tier },
      });
    }

    if (data.direction === 'downgrade' && targetRank >= currentRank) {
      this.throwError({
        message: `Target tier ${data.targetTier} must be lower than current tier ${customer.tier}`,
        code: 'DCT002',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { targetTier: data.targetTier, currentTier: customer.tier },
      });
    }

    const [updatedCustomer] = await dbClient
      .update(Customers)
      .set({
        tier: data.targetTier,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(Customers.id, customer.id),
          eq(Customers.tenantId, data.tenantId),
          isNull(Customers.deletedAt),
        ),
      )
      .returning();

    if (!updatedCustomer) {
      this.throwError({
        message: 'Unable to update customer tier',
        code: 'CUSTOMER_TIER_UPDATE_FAILED',
        httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      });
    }

    return updatedCustomer;
  }

  async upgradeCustomerTier(data: ChangeCustomerTierInput, tx: DbClient) {
    return this.changeCustomerTier({ ...data, direction: 'upgrade' }, tx);
  }

  async downgradeCustomerTier(data: ChangeCustomerTierInput, tx: DbClient) {
    return this.changeCustomerTier({ ...data, direction: 'downgrade' }, tx);
  }
}
