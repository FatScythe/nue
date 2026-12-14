import { Injectable } from '@nestjs/common';

import { plainToInstance } from 'class-transformer';
import { and, eq, isNull } from 'drizzle-orm';

import {
  AccountProducts,
  DbClient,
  GeneralLedgerRepository,
  GeneralLedgers,
  GlStatus,
  LoanDetails,
  RedisService,
  SavingsDetails,
} from '@libs/database';
import { ApiReqUser, TransferPayload } from '@libs/common';
import {
  CreateGlAccountDto,
  GetGlAccountsQueryDto,
  GetGlTransactionsQueryDto,
  UpdateGlAccountDto,
} from '@libs/common/dto';
import { GLedgerService } from '@libs/modules';
import { IdempotencyService } from '@libs/idempotency';

import { GenericRespDto } from '../common/dto';
import { ApiErrorCode } from '../common/enums';
import { ApiException } from '../common/exception';
import {
  CreateGlAccountRespDto,
  GlAccountItemRespDto,
  GlTransactionItemRespDto,
  PaginatedGlAccountsRespDto,
} from './dto';

@Injectable()
export class AccountingService {
  constructor(
    private readonly generalLedgerRepo: GeneralLedgerRepository,
    private readonly gLedgerService: GLedgerService,
    private readonly redisService: RedisService,
    private readonly idempotencyService: IdempotencyService,
  ) {}

  private get db() {
    return this.generalLedgerRepo.dbClient;
  }

  async createGlAccount(dto: CreateGlAccountDto, user: ApiReqUser) {
    const { tenantId, id: userId } = user;

    let parentGlId: string | null = null;

    if (dto.parentGlCode) {
      const parent = await this.generalLedgerRepo.findOne({
        selectFn: (gl) => ({ id: gl.id, parentId: gl.parentId }),
        where: and(
          eq(GeneralLedgers.code, dto.parentGlCode),
          eq(GeneralLedgers.tenantId, tenantId!),
          isNull(GeneralLedgers.deletedAt),
        ),
      });

      if (!parent) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'parent GL account not found',
          { error_code: 'CGA002' },
        );
      }

      if (parent.parentId) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'parent GL account is a sub ledger',
          { error_code: 'CGA003' },
        );
      }

      parentGlId = parent.id;
    }

    const glAccount = await this.gLedgerService.createGl(
      {
        tenantId: tenantId!,
        code: dto.code,
        name: dto.name,
        category: dto.category,
        normalBalance: dto.normalBalance,
        status: GlStatus.Active,
        parentId: parentGlId,
        isParentValidated: Boolean(parentGlId),
        allowDirectBooking: dto.allowDirectBooking ?? true,
        createdBy: userId,
        approvedBy: userId,
      },
      this.db,
    );

    return {
      message: 'created general ledger sucessfully',
      data: plainToInstance(CreateGlAccountRespDto, {
        glCode: glAccount.code,
      }),
    };
  }

  async getGls(query: GetGlAccountsQueryDto, user: ApiReqUser) {
    const tenantId = user.tenantId!;

    const result = await this.gLedgerService.getGls(
      {
        tenantId,
        page: query.page,
        limit: query.limit,
        category: query.category,
        status: query.status,
        parentId: query.parentId,
        allowDirectBooking: query.allowDirectBooking,
        search: query.search,
      },
      this.db,
    );

    return plainToInstance(PaginatedGlAccountsRespDto, {
      data: result.data,
      meta: result.meta,
    });
  }

  async getSingleGl(glId: string, user: ApiReqUser) {
    const tenantId = user.tenantId!;

    const gl = await this.gLedgerService.getSingleGl({
      glId,
      tenantId,
      dbClient: this.db,
    });

    return {
      data: plainToInstance(GlAccountItemRespDto, gl, {
        excludeExtraneousValues: true,
      }),
    };
  }

  async getGlTransactions({
    glId,
    query,
    user,
  }: {
    glId: string;
    query: GetGlTransactionsQueryDto;
    user: ApiReqUser;
  }) {
    const tenantId = user.tenantId!;

    const result = await this.gLedgerService.getGlTransactions(
      {
        glId,
        tenantId,
        page: query.page,
        limit: query.limit,
        status: query.status,
        includeEntryLines: query.includeEntryLines,
      },
      this.db,
    );

    return {
      data: plainToInstance(GlTransactionItemRespDto, result.data),
      meta: result.meta,
    };
  }

  async updateGl({
    glId,
    dto,
    user,
  }: {
    glId: string;
    dto: UpdateGlAccountDto;
    user: ApiReqUser;
  }) {
    const tenantId = user.tenantId!;
    const updatedBy = user.id;

    let resolvedParentId: string | null | undefined = dto.parentGlId;
    let isParentValidated = false;

    if (dto.parentGlId ?? dto.parentGlCode) {
      const parent = await this.generalLedgerRepo.findOne({
        selectFn: (gl) => ({ id: gl.id, parentId: gl.parentId }),
        where: and(
          dto.parentGlId
            ? eq(GeneralLedgers.id, dto.parentGlId)
            : eq(GeneralLedgers.code, dto.parentGlCode!),
          eq(GeneralLedgers.tenantId, tenantId),
          isNull(GeneralLedgers.deletedAt),
        ),
      });

      if (!parent) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'parent GL account not found',
          { error_code: 'UGL001' },
        );
      }

      if (parent.parentId) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          'parent GL account is a sub ledger',
          { error_code: 'UGL002' },
        );
      }

      resolvedParentId = parent.id;
      isParentValidated = true;
    }

    await this.gLedgerService.updateGl({
      params: {
        glId,
        tenantId,
        updatedBy,
        patch: {
          name: dto.name,
          code: dto.code,
          category: dto.category,
          status: dto.status,
          parentId: resolvedParentId,
          allowDirectBooking: dto.allowDirectBooking,
        },
      },
      dbClient: this.db,
    });

    return plainToInstance(GenericRespDto, {
      message: 'updated general ledger successfully',
    });
  }

  /**
   * Executes a multi-leg double-entry general ledger and account transfer.
   * Validates payload item limits, balanced debit/credit sums, account existence,
   * direct GL booking permissions, and sufficient available balances with row-level locking.
   * */
  async postMultiLegTransfer(
    payload: TransferPayload,
    context: {
      userId: string;
      officeId: number;
      tenantId: number;
      requestPath: string;
      idempotencyKey?: string;
      accountProducts?: (typeof AccountProducts.$inferSelect)[];
      accountDetails?: Array<
        typeof LoanDetails.$inferSelect | typeof SavingsDetails.$inferSelect
      >;
    },
    dbTrnx?: DbClient,
  ) {
    const response = await this.gLedgerService.postMultiLegTransfer(
      payload,
      context,
      dbTrnx ?? this.db,
      this.redisService,
      this.idempotencyService,
    );

    return response;
  }
}
