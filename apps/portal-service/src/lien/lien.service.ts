import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, isNull } from 'drizzle-orm';
import moment from 'moment';

import { Accounts, LienRepository } from '@libs/database';
import {
  Calculator,
  CoreException,
  emptyPaginatedResponse,
  isDefined,
  LIEN_EXPIRATION_SWEEP_HOURS,
  PortalReqUser,
} from '@libs/common';
import {
  GetAccountLiensQueryDto,
  GetLiensQueryDto,
  PlaceLienDto,
} from '@libs/common/dto';
import { GLienService, GOfficeService } from '@libs/modules';
import { BackgroundProcess, LienWorkerEnum } from '@libs/background-process';

import { ClientException } from '../common/exceptions';

@Injectable()
export class LienService {
  private readonly DP = 2;

  constructor(
    private readonly lienRepo: LienRepository,
    private readonly gLienService: GLienService,
    private readonly gOfficeService: GOfficeService,
    private readonly backgroundProcess: BackgroundProcess,
    private readonly calc: Calculator,
  ) {}

  private get db() {
    return this.lienRepo.dbClient;
  }

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'LNS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }

  private async resolveOfficeId(
    requestedOfficeId: number | undefined,
    user: PortalReqUser,
  ) {
    const tenantId = user.tenantId!;
    const userId = user.sub;
    const userOfficeId = user.officeId ?? null;

    if (!requestedOfficeId) {
      return userOfficeId;
    }

    try {
      await this.gOfficeService.assertUserCanManageOffices(
        {
          tenantId,
          userId,
          targetOfficeIds: [requestedOfficeId],
        },
        this.db,
      );
      return requestedOfficeId;
    } catch (error) {
      if (error instanceof CoreException) {
        return userOfficeId;
      }
      throw error;
    }
  }

  async getAllLien(query: GetLiensQueryDto, user: PortalReqUser) {
    const officeId = await this.resolveOfficeId(query.officeId, user);
    const page = Number(query?.page ?? '1');
    const limit = Number(query?.limit ?? '10');

    let accountId = query.accountId?.trim();
    if (!accountId && query.accountNumber?.trim()) {
      const [account] = await this.db
        .select({ id: Accounts.id })
        .from(Accounts)
        .where(
          and(
            eq(Accounts.accountNumber, query.accountNumber.trim()),
            eq(Accounts.tenantId, user.tenantId!),
            isNull(Accounts.deletedAt),
          ),
        )
        .limit(1);

      if (!account) {
        return emptyPaginatedResponse(page, limit);
      }
      accountId = account.id;
    }

    const { data, meta } = await this.gLienService.getAllLien(
      {
        tenantId: user.tenantId!,
        page,
        limit,
        accountId,
        officeId,
        status: query.status,
        reference: query.reference,
      },
      this.db,
    );

    return {
      data,
      meta,
    };
  }

  async getAccountLien({
    accountId,
    query,
    user,
  }: {
    accountId: string;
    query: GetAccountLiensQueryDto;
    user: PortalReqUser;
  }) {
    const [account] = await this.db
      .select({ officeId: Accounts.officeId, lienAmount: Accounts.lienAmount })
      .from(Accounts)
      .where(
        and(
          eq(Accounts.id, accountId),
          eq(Accounts.tenantId, user.tenantId!),
          isNull(Accounts.deletedAt),
        ),
      )
      .limit(1);

    if (!account) {
      this.throwClientError({
        code: 'GL001',
        message: 'Account not found',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { accountId },
      });
    }

    if (
      isDefined<number>(user.officeId) &&
      account.officeId !== user.officeId
    ) {
      this.throwClientError({
        code: 'OFFICE_ACCESS_DENIED',
        message: 'Account does not belong to the specified office',
        httpStatus: HttpStatus.FORBIDDEN,
        details: { accountId, officeId: user.officeId },
      });
    }

    const { data: liens, meta } = await this.gLienService.getAccountLien(
      {
        tenantId: user.tenantId!,
        accountId,
        page: query.page,
        limit: query.limit,
        status: query.status,
        reference: query.reference,
      },
      this.db,
    );

    return {
      data: {
        liens,
        accountLienAmount: this.calc.toMajorStr(account.lienAmount, this.DP),
      },
      meta,
    };
  }

  async getSingleLien(lienId: string, user: PortalReqUser) {
    const lien = await this.gLienService.getSingleLien(
      {
        lienId,
        tenantId: user.tenantId!,
        officeId: user.officeId,
      },
      this.db,
    );

    return {
      data: lien,
    };
  }

  async placeLien(dto: PlaceLienDto, user: PortalReqUser) {
    const lien = await this.gLienService.placeLien(
      {
        tenantId: user.tenantId!,
        userId: user.sub,
        officeId: user.officeId,
        accountId: dto.accountId,
        amountMajor: dto.amount,
        reason: dto.reason,
        reference: dto.reference,
        expiresAt: dto.expiresAt,
        approvedBy: user.sub,
      },
      this.db,
    );

    const MAX_EXPIRATION_HOURS = LIEN_EXPIRATION_SWEEP_HOURS;
    if (lien.expiresAt) {
      const now = moment();
      const expiresAt = moment(lien.expiresAt);
      const threshold = moment().add(MAX_EXPIRATION_HOURS, 'hours');

      if (expiresAt.isAfter(now) && expiresAt.isBefore(threshold)) {
        await this.backgroundProcess.dispatchLien(
          LienWorkerEnum.ProcessLienExpiration,
          {
            lienId: lien.id,
            tenantId: lien.tenantId,
            accountId: lien.accountId,
          },
          {
            delay: expiresAt.diff(now),
            jobId: `process-lien-expiration-${lien.id}`,
            removeOnComplete: true,
          },
        );
      }
    }

    return {
      message: 'lien placed successfully',
      data: { lienId: lien.id },
    };
  }

  async releaseLien(lienId: string, user: PortalReqUser) {
    await this.gLienService.releaseLien(
      {
        lienId,
        tenantId: user.tenantId!,
        userId: user.sub,
        officeId: user.officeId,
      },
      this.db,
    );

    return {
      message: 'lien released and funds unlocked',
    };
  }
}
