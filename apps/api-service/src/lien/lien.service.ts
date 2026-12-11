import { Injectable } from '@nestjs/common';

import { plainToInstance } from 'class-transformer';
import { and, eq, isNull } from 'drizzle-orm';
import moment from 'moment';

import { Accounts, LienRepository } from '@libs/database';
import {
  Calculator,
  CoreException,
  CoreReqUser,
  isDefined,
  LIEN_EXPIRATION_SWEEP_HOURS,
} from '@libs/common';
import {
  GetAccountLiensQueryDto,
  GetLiensQueryDto,
  PlaceLienDto,
} from '@libs/common/dto';
import { GLienService, GOfficeService } from '@libs/modules';
//libs...
import { BackgroundProcess, LienWorkerEnum } from '@libs/background-process';

import { ApiErrorCode } from '../common/enums';
import { ApiException } from '../common/exception';
import {
  LienItemRespDto,
  PaginatedLiensRespDto,
  PlaceLienRespDto,
  ReleaseLienRespDto,
} from './dto';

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

  private async resolveOfficeId(
    requestedOfficeId: number | undefined,
    user: CoreReqUser,
  ) {
    const tenantId = user.tenantId!;
    const userId = user.id;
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

  async getAllLien(query: GetLiensQueryDto, user: CoreReqUser) {
    const officeId = await this.resolveOfficeId(query.officeId, user);

    const { data, meta } = await this.gLienService.getAllLien(
      {
        tenantId: user.tenantId!,
        page: query.page,
        limit: query.limit,
        accountId: query.accountId,
        officeId,
        status: query.status,
        reference: query.reference,
      },
      this.db,
    );

    return {
      data: plainToInstance(LienItemRespDto, data),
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
    user: CoreReqUser;
  }) {
    const officeId = user.officeId;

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
      throw new ApiException(ApiErrorCode.InvalidAccount, 'account not found');
    }

    if (isDefined<number>(officeId) && account.officeId !== officeId) {
      throw new ApiException(
        ApiErrorCode.AccessForbidden,
        'account does not belong to the specified office',
        { error_code: 'OFFICE_ACCESS_DENIED' },
      );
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

    return plainToInstance(PaginatedLiensRespDto, {
      data: {
        liens,
        accountLienAmount: this.calc.toMajorStr(account.lienAmount, this.DP),
      },
      meta,
    });
  }

  async getSingleLien(lienId: string, user: CoreReqUser) {
    const lien = await this.gLienService.getSingleLien(
      {
        lienId,
        tenantId: user.tenantId!,
        officeId: user.officeId,
      },
      this.db,
    );

    return {
      data: plainToInstance(LienItemRespDto, lien),
    };
  }

  async placeLien(dto: PlaceLienDto, user: CoreReqUser) {
    const lien = await this.gLienService.placeLien(
      {
        tenantId: user.tenantId!,
        userId: user.id,
        officeId: user.officeId,
        accountId: dto.accountId,
        amountMajor: dto.amount,
        reason: dto.reason,
        reference: dto.reference,
        expiresAt: dto.expiresAt,
        approvedBy: user.id,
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
      data: plainToInstance(PlaceLienRespDto, { lienId: lien.id }),
    };
  }

  async releaseLien(lienId: string, user: CoreReqUser) {
    const released = await this.gLienService.releaseLien(
      {
        lienId,
        tenantId: user.tenantId!,
        userId: user.id,
        officeId: user.officeId,
      },
      this.db,
    );

    return {
      message: 'lien released and funds unlocked',
      data: plainToInstance(ReleaseLienRespDto, {
        lienId: released.lien.id,
        status: released.lien.status,
        releasedAmount: released.releasedAmountMajor,
        releasedAt: released.releasedAt,
      }),
    };
  }
}
