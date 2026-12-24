import { HttpStatus, Injectable } from '@nestjs/common';

import { and, desc, eq, isNull, SQL } from 'drizzle-orm';
import moment from 'moment';
import { uuidv7 } from 'uuidv7';

import {
  AccountRepository,
  Accounts,
  AccountStatus,
  DBTransaction,
  LienRepository,
  Liens,
  LienStatus,
} from '@libs/database';
import {
  calculatePaginationMeta,
  Calculator,
  executeTransaction,
  isDefined,
} from '@libs/common';
import { GAccountService } from '@libs/modules';

import { throwLibModuleError } from '../utils';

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
    private readonly lienRepo: LienRepository,
    private readonly accountRepo: AccountRepository,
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
    const {
      message,
      code = 'GLNS',
      httpStatus = HttpStatus.BAD_REQUEST,
      details,
    } = data;
    return throwLibModuleError({
      code,
      message,
      module: 'LIEN',
      httpStatus,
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

  async getAllLien(params: GetAllLienParams, tx?: DBTransaction) {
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

    const [liens, total] = await this.lienRepo.findAndCount(
      {
        where: whereClause,
        joinFn: (query) =>
          query.innerJoin(
            Accounts,
            and(
              eq(Accounts.id, Liens.accountId),
              eq(Accounts.tenantId, params.tenantId),
              isNull(Accounts.deletedAt),
            ),
          ),
        limit,
        offset,
        orderBy: desc(Liens.createdAt),
      },
      tx,
    );

    return {
      data: liens.map((lien) => this.formatLien(lien)),
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async getAccountLien(params: GetAccountLienParams, tx?: DBTransaction) {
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

    const [liens, total] = await this.lienRepo.findAndCount(
      {
        where: whereClause,
        limit,
        offset,
        orderBy: desc(Liens.createdAt),
      },
      tx,
    );

    return {
      data: liens.map((lien) => this.formatLien(lien)),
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
    tx?: DBTransaction,
  ) {
    const row = await this.lienRepo.findOne(
      {
        selectFn: (table) => ({
          lien: table,
          accountOfficeId: Accounts.officeId,
        }),
        where: and(
          eq(Liens.id, lienId),
          eq(Liens.tenantId, tenantId),
          isNull(Liens.deletedAt),
        ),
        joinFn: (query) =>
          query.innerJoin(
            Accounts,
            and(
              eq(Accounts.id, Liens.accountId),
              eq(Accounts.tenantId, tenantId),
              isNull(Accounts.deletedAt),
            ),
          ),
      },
      tx,
    );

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

  async placeLien(params: PlaceLienParams, tx?: DBTransaction) {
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

    return executeTransaction(
      this.lienRepo.dbClient,
      async (tx) => {
        const account = await this.accountRepo.findOne(
          {
            where: and(
              eq(Accounts.id, accountId),
              eq(Accounts.tenantId, tenantId),
              isNull(Accounts.deletedAt),
            ),
            lock: 'update',
          },
          tx,
        );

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
          await this.gAccountService.resolveAvailableBalance(
            {
              account,
            },
            tx,
          );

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

        const accountUpdatePayload = {
          lienAmount: BigInt(newLienAmount),
          updatedAt: new Date(),
        };

        await this.accountRepo.update(
          and(eq(Accounts.id, account.id), eq(Accounts.tenantId, tenantId))!,
          accountUpdatePayload,
          tx,
        );

        const lienInsertPayload = {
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
        };

        const createdLien = await this.lienRepo.create(lienInsertPayload, tx);

        if (!createdLien) {
          this.throwError({
            code: 'LIEN_CREATE_FAILED',
            message: 'unable to place lien',
            httpStatus: HttpStatus.SERVICE_UNAVAILABLE,
            details: { accountId, reference },
          });
        }

        return createdLien;
      },
      tx,
    );
  }

  async releaseLien(params: ReleaseLienParams, tx?: DBTransaction) {
    const { lienId, tenantId, userId, officeId } = params;
    const transactionAt = new Date();

    return executeTransaction(
      this.lienRepo.dbClient,
      async (tx) => {
        const lien = await this.lienRepo.findOne(
          {
            where: and(eq(Liens.id, lienId), eq(Liens.tenantId, tenantId)),
            lock: 'update',
          },
          tx,
        );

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

        const account = await this.accountRepo.findOne(
          {
            where: and(
              eq(Accounts.id, lien.accountId),
              eq(Accounts.tenantId, tenantId),
            ),
            lock: 'update',
          },
          tx,
        );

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

        const accountUpdatePayload = {
          lienAmount: BigInt(restoredLienAmountMinor),
          updatedAt: transactionAt,
        };

        await await this.accountRepo.update(
          and(eq(Accounts.id, account.id), eq(Accounts.tenantId, tenantId))!,
          accountUpdatePayload,
          tx,
        );

        const lienUpdatePayload = {
          status: targetStatus,
          releasedBy: userId === 'SYSTEM' ? null : userId,
          updatedAt: transactionAt,
        };

        const updatedLien = await this.lienRepo.update(
          and(
            eq(Liens.id, lien.id),
            eq(Liens.tenantId, tenantId),
            eq(Liens.accountId, account.id),
          )!,
          lienUpdatePayload,
          tx,
        );

        if (!updatedLien) {
          this.throwError({
            code: 'LIEN_RELEASE_FAILED',
            message: 'unable to release lien',
            httpStatus: HttpStatus.SERVICE_UNAVAILABLE,
          });
        }

        return {
          lien: updatedLien,
          releasedAmountMajor: this.calc.toMajorStr(lien.amount, this.DP),
          releasedAt: transactionAt,
        };
      },
      tx,
    );
  }
}
