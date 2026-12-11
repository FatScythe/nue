import { HttpStatus, Injectable } from '@nestjs/common';

import { and, desc, eq, isNull, sql, SQL } from 'drizzle-orm';
import moment from 'moment';
import { uuidv7 } from 'uuidv7';

import {
  Accounts,
  AccountStatus,
  DbClient,
  extractPgError,
  IDX_UNIQUE_TENANT_REFERENCE,
  Liens,
  LienStatus,
  PgErrorCode,
} from '@libs/database';
import {
  calculatePaginationMeta,
  Calculator,
  CoreException,
  isDefined,
} from '@libs/common';
import { GAccountService } from '@libs/modules';

export interface GetAllLienParams {
  tenantId: number;
  page?: number;
  limit?: number;
  accountId?: string;
  officeId?: number | null;
  status?: LienStatus;
  reference?: string;
}

export interface GetAccountLienParams {
  tenantId: number;
  accountId: string;
  page?: number;
  limit?: number;
  status?: LienStatus;
  reference?: string;
}

export interface PlaceLienParams {
  tenantId: number;
  userId: string;
  officeId?: number | null;
  accountId: string;
  amountMajor: string;
  reason?: string | null;
  reference: string;
  expiresAt?: Date | string | null;
  approvedBy?: string | null;
}

export interface ReleaseLienParams {
  lienId: string;
  tenantId: number;
  userId: string;
  officeId?: number | null;
}

@Injectable()
export class GLienService {
  private readonly DP = 2;

  constructor(
    private readonly calc: Calculator,
    private readonly gAccountService: GAccountService,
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
      code: code ?? 'GLS',
      message,
      layer: 'LIB',
      module: 'LIEN',
      httpStatus: httpStatus ?? HttpStatus.BAD_REQUEST,
      details,
    });
  }

  private formatLien(lien: typeof Liens.$inferSelect) {
    const { amount, tenantId, deletedAt: _deletedAt, ...rest } = lien;
    return {
      ...rest,
      amount: this.calc.toMajorStr(amount, this.DP),
    };
  }

  private handleLienDbError(
    error: unknown,
    context: Record<string, unknown>,
  ): never {
    if (error instanceof CoreException) {
      throw error;
    }

    const { pgCode, pgConstraint, pgDetail } = extractPgError(error);

    if (pgCode === PgErrorCode.UniqueViolation) {
      if (
        pgConstraint === IDX_UNIQUE_TENANT_REFERENCE ||
        pgConstraint?.includes('reference') ||
        pgDetail?.includes('reference')
      ) {
        this.throwError({
          code: 'LIEN_DUPLICATE_REFERENCE',
          message: 'reference is already used',
          httpStatus: HttpStatus.CONFLICT,
          details: { pgCode, pgConstraint, pgDetail, ...context },
        });
      }

      this.throwError({
        code: 'LIEN_DUPLICATE_RECORD',
        message: 'duplicate lien record violates unique constraint',
        httpStatus: HttpStatus.CONFLICT,
        details: { pgCode, pgConstraint, pgDetail, ...context },
      });
    }

    if (pgCode === PgErrorCode.ForeignKeyViolation) {
      this.throwError({
        code: 'LIEN_INVALID_REFERENCE',
        message: 'referenced account, tenant, or user does not exist',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { pgCode, pgConstraint, pgDetail, ...context },
      });
    }

    if (pgCode === PgErrorCode.NotNullViolation) {
      this.throwError({
        code: 'LIEN_MISSING_REQUIRED_FIELD',
        message: 'missing required lien field',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { pgCode, pgConstraint, pgDetail, ...context },
      });
    }

    this.throwError({
      code: 'LIEN_PERSISTENCE_ERROR',
      message: 'failed to persist lien changes',
      httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      details: { pgCode, pgConstraint, pgDetail, ...context },
    });
  }

  async getAllLien(params: GetAllLienParams, dbClient: DbClient) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 10));
    const offset = (page - 1) * limit;

    const filters: (SQL | undefined)[] = [
      eq(Liens.tenantId, params.tenantId),
      isNull(Liens.deletedAt),
    ];

    if (params.accountId) {
      filters.push(eq(Liens.accountId, params.accountId));
    }

    if (isDefined<number>(params.officeId)) {
      filters.push(eq(Accounts.officeId, params.officeId));
    }

    if (params.status) {
      filters.push(eq(Liens.status, params.status));
    }

    const reference = params.reference?.trim();
    if (reference) {
      filters.push(eq(Liens.reference, reference));
    }

    const whereClause = and(...filters);

    const rows = await dbClient
      .select({ lien: Liens })
      .from(Liens)
      .innerJoin(
        Accounts,
        and(
          eq(Accounts.id, Liens.accountId),
          eq(Accounts.tenantId, params.tenantId),
          isNull(Accounts.deletedAt),
        ),
      )
      .where(whereClause)
      .limit(limit)
      .offset(offset)
      .orderBy(desc(Liens.createdAt));

    const [{ count: totalCount }] = await dbClient
      .select({ count: sql<number>`count(*)::int` })
      .from(Liens)
      .innerJoin(
        Accounts,
        and(
          eq(Accounts.id, Liens.accountId),
          eq(Accounts.tenantId, params.tenantId),
          isNull(Accounts.deletedAt),
        ),
      )
      .where(whereClause);

    const total = Number(totalCount ?? 0);

    return {
      data: rows.map(({ lien }) => this.formatLien(lien)),
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async getAccountLien(params: GetAccountLienParams, dbClient: DbClient) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 10));
    const offset = (page - 1) * limit;

    const filters: (SQL | undefined)[] = [
      eq(Liens.tenantId, params.tenantId),
      eq(Liens.accountId, params.accountId),
      isNull(Liens.deletedAt),
    ];

    if (params.status) {
      filters.push(eq(Liens.status, params.status));
    }

    const reference = params.reference?.trim();
    if (reference) {
      filters.push(eq(Liens.reference, reference));
    }

    const whereClause = and(...filters);

    const rows = await dbClient
      .select()
      .from(Liens)
      .where(whereClause)
      .limit(limit)
      .offset(offset)
      .orderBy(desc(Liens.createdAt));

    const [{ count: totalCount }] = await dbClient
      .select({ count: sql<number>`count(*)::int` })
      .from(Liens)
      .where(whereClause);

    const total = Number(totalCount ?? 0);

    return {
      data: rows.map((lien) => this.formatLien(lien)),
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async getSingleLien(
    {
      lienId,
      tenantId,
      officeId,
    }: {
      lienId: string;
      tenantId: number;
      officeId?: number | null;
    },
    dbClient: DbClient,
  ) {
    const [row] = await dbClient
      .select({
        lien: Liens,
        accountOfficeId: Accounts.officeId,
      })
      .from(Liens)
      .innerJoin(
        Accounts,
        and(
          eq(Accounts.id, Liens.accountId),
          eq(Accounts.tenantId, tenantId),
          isNull(Accounts.deletedAt),
        ),
      )
      .where(
        and(
          eq(Liens.id, lienId),
          eq(Liens.tenantId, tenantId),
          isNull(Liens.deletedAt),
        ),
      )
      .limit(1);

    if (!row) {
      this.throwError({
        code: 'LIEN_NOT_FOUND',
        message: 'lien record not found',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { lienId, tenantId },
      });
    }

    if (isDefined<number>(officeId) && row.accountOfficeId !== officeId) {
      this.throwError({
        code: 'OFFICE_ACCESS_DENIED',
        message: 'account does not belong to the specified office',
        httpStatus: HttpStatus.FORBIDDEN,
        details: { lienId, accountOfficeId: row.accountOfficeId, officeId },
      });
    }

    return this.formatLien(row.lien);
  }

  async placeLien(params: PlaceLienParams, dbClient: DbClient) {
    const {
      tenantId,
      userId,
      officeId,
      accountId,
      amountMajor,
      reason,
      reference,
      expiresAt,
      approvedBy,
    } = params;

    const MIN_EXPIRATION_BUFFER_SECONDS = 10;

    if (
      expiresAt &&
      moment(expiresAt).isBefore(
        moment().add(MIN_EXPIRATION_BUFFER_SECONDS, 'seconds'),
      )
    ) {
      this.throwError({
        code: 'LIEN_INVALID_EXPIRY',
        message: `expiry date must be at least ${MIN_EXPIRATION_BUFFER_SECONDS} seconds in the future`,
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { expiresAt },
      });
    }

    try {
      return await dbClient.transaction(async (tx) => {
        const [account] = await tx
          .select()
          .from(Accounts)
          .where(
            and(
              eq(Accounts.id, accountId),
              eq(Accounts.tenantId, tenantId),
              isNull(Accounts.deletedAt),
            ),
          )
          .for('update');

        if (!account) {
          this.throwError({
            code: 'LIEN_ACCOUNT_NOT_FOUND',
            message: 'account not found',
            httpStatus: HttpStatus.NOT_FOUND,
            details: { accountId, tenantId },
          });
        }

        if (account.status !== AccountStatus.Active) {
          this.throwError({
            code: 'LIEN_ACCOUNT_INACTIVE',
            message: 'account is not active',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { accountId, status: account.status },
          });
        }

        if (isDefined<number>(officeId) && account.officeId !== officeId) {
          this.throwError({
            code: 'OFFICE_ACCESS_DENIED',
            message: 'account does not belong to the specified office',
            httpStatus: HttpStatus.FORBIDDEN,
            details: { accountId, accountOfficeId: account.officeId, officeId },
          });
        }

        const lienAmountMinor = this.calc.toMinor(amountMajor);

        const availableBalance =
          await this.gAccountService.resolveAvailableBalance({
            account,
            tx,
          });

        if (this.calc.isLessThan(availableBalance, lienAmountMinor)) {
          this.throwError({
            code: 'LIEN_INSUFFICIENT_FUNDS',
            message: 'insufficient available balance to place lien',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: {
              accountId,
              availableBalance: this.calc.toMajorStr(availableBalance, this.DP),
              lienAmount: amountMajor,
            },
          });
        }

        const newLienAmount = this.calc.add(
          account.lienAmount,
          lienAmountMinor,
        );

        await tx
          .update(Accounts)
          .set({
            lienAmount: BigInt(newLienAmount),
            updatedAt: new Date(),
          })
          .where(
            and(eq(Accounts.id, account.id), eq(Accounts.tenantId, tenantId)),
          );

        const [createdLien] = await tx
          .insert(Liens)
          .values({
            id: uuidv7(),
            tenantId,
            accountId: account.id,
            amount: BigInt(lienAmountMinor),
            reason: reason ?? null,
            reference: reference.trim(),
            status: LienStatus.Active,
            expiresAt: expiresAt ? new Date(expiresAt) : null,
            createdBy: userId,
            approvedBy: approvedBy ?? userId,
          })
          .returning();

        if (!createdLien) {
          this.throwError({
            code: 'LIEN_CREATE_FAILED',
            message: 'unable to place lien',
            httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
            details: { accountId, reference },
          });
        }

        return createdLien;
      });
    } catch (error) {
      this.handleLienDbError(error, { accountId, reference, tenantId });
    }
  }

  async releaseLien(params: ReleaseLienParams, dbClient: DbClient) {
    const { lienId, tenantId, userId, officeId } = params;
    const transactionAt = new Date();

    try {
      return await dbClient.transaction(async (tx) => {
        const [lien] = await tx
          .select()
          .from(Liens)
          .where(
            and(
              eq(Liens.id, lienId),
              eq(Liens.tenantId, tenantId),
              isNull(Liens.deletedAt),
            ),
          )
          .for('update');

        if (!lien) {
          this.throwError({
            code: 'LIEN_NOT_FOUND',
            message: 'lien record not found',
            httpStatus: HttpStatus.NOT_FOUND,
            details: { lienId, tenantId },
          });
        }

        if (lien.status !== LienStatus.Active) {
          this.throwError({
            code: 'LIEN_NOT_ACTIVE',
            message: 'lien is no longer active',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { lienId, status: lien.status },
          });
        }

        const isExpired =
          lien.expiresAt && moment(lien.expiresAt).isBefore(transactionAt);
        const targetStatus = isExpired
          ? LienStatus.Voided
          : LienStatus.Released;

        const [account] = await tx
          .select()
          .from(Accounts)
          .where(
            and(
              eq(Accounts.id, lien.accountId),
              eq(Accounts.tenantId, tenantId),
            ),
          )
          .for('update');

        if (!account) {
          this.throwError({
            code: 'LIEN_ACCOUNT_NOT_FOUND',
            message: 'associated account not found',
            httpStatus: HttpStatus.NOT_FOUND,
            details: { lienId, accountId: lien.accountId },
          });
        }

        if (isDefined<number>(officeId) && account.officeId !== officeId) {
          this.throwError({
            code: 'OFFICE_ACCESS_DENIED',
            message: 'account does not belong to the specified office',
            httpStatus: HttpStatus.FORBIDDEN,
            details: { lienId, accountOfficeId: account.officeId, officeId },
          });
        }

        const restoredLienAmountMinor = this.calc.subtract(
          account.lienAmount,
          lien.amount,
        );

        if (this.calc.isLessThan(restoredLienAmountMinor, '0')) {
          this.throwError({
            code: 'LIEN_BALANCE_MISMATCH',
            message: 'releasing lien would cause balance mismatch',
            httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
            details: {
              lienId,
              accountId: account.id,
              restoredLienAmount: this.calc.toMajorStr(
                restoredLienAmountMinor,
                this.DP,
              ),
            },
          });
        }

        await tx
          .update(Accounts)
          .set({
            lienAmount: BigInt(restoredLienAmountMinor),
            updatedAt: transactionAt,
          })
          .where(
            and(eq(Accounts.id, account.id), eq(Accounts.tenantId, tenantId)),
          );

        const [updatedLien] = await tx
          .update(Liens)
          .set({
            status: targetStatus,
            releasedBy: userId === 'SYSTEM' ? null : userId,
            updatedAt: transactionAt,
          })
          .where(
            and(
              eq(Liens.id, lien.id),
              eq(Liens.tenantId, tenantId),
              eq(Liens.accountId, account.id),
            ),
          )
          .returning();

        return {
          lien: updatedLien,
          releasedAmountMajor: this.calc.toMajorStr(lien.amount, this.DP),
          releasedAt: transactionAt,
        };
      });
    } catch (error) {
      this.handleLienDbError(error, { lienId, tenantId });
    }
  }
}
