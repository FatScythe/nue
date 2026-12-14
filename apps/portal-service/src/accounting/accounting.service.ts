import { HttpStatus, Injectable } from '@nestjs/common';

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
import { PortalReqUser, TransferPayload } from '@libs/common';
import {
  GetGlAccountsQueryDto,
  GetGlTransactionsQueryDto,
  UpdateGlAccountDto,
} from '@libs/common/dto';
import { GLedgerService } from '@libs/modules';
import { IdempotencyService } from '@libs/idempotency';

import { ClientException } from '../common/exceptions';
import { CreatePortalGlAccountDto } from './dto';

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

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'ACCS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }

  async createGlAccount(dto: CreatePortalGlAccountDto, user: PortalReqUser) {
    const { tenantId, sub: userId } = user;

    let parentGlId: string | null = dto?.parentGlId ?? null;

    if (dto.parentGlId || dto.parentGlCode) {
      const parent = await this.generalLedgerRepo.findOne({
        selectFn: (gl) => ({ id: gl.id, parentId: gl.parentId }),
        where: and(
          dto.parentGlId
            ? eq(GeneralLedgers.id, dto.parentGlId)
            : eq(GeneralLedgers.code, dto.parentGlCode!),
          eq(GeneralLedgers.tenantId, tenantId!),
          isNull(GeneralLedgers.deletedAt),
        ),
      });

      if (!parent) {
        this.throwClientError({
          message: 'Parent GL account not found',
          code: 'CGA001',
        });
      }

      if (parent.parentId) {
        this.throwClientError({
          message: 'Parent GL account is a sub ledger',
          code: 'CGA002',
        });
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
      message: 'Created general ledger sucessfully',
      data: {
        glCode: glAccount.code,
      },
    };
  }

  async getGls(query: GetGlAccountsQueryDto, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const { data, meta } = await this.gLedgerService.getGls(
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

    return {
      data,
      meta,
    };
  }

  async getSingleGl(glId: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const data = await this.gLedgerService.getSingleGl({
      glId,
      tenantId,
      dbClient: this.db,
    });

    return data;
  }

  async getGlTransactions({
    glId,
    query,
    user,
  }: {
    glId: string;
    query: GetGlTransactionsQueryDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;

    const { data, meta } = await this.gLedgerService.getGlTransactions(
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
      data,
      meta,
    };
  }

  async updateGl({
    glId,
    dto,
    user,
  }: {
    glId: string;
    dto: UpdateGlAccountDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;
    const updatedBy = user.sub;

    let resolvedParentId: string | null | undefined = dto.parentGlId;
    let isParentValidated = false;

    if (dto.parentGlId || dto.parentGlCode) {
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
        this.throwClientError({
          message: 'Parent GL account not found',
          code: 'UGL001',
          httpStatus: HttpStatus.NOT_FOUND,
        });
      }

      if (parent.parentId) {
        this.throwClientError({
          message: 'Parent GL account is a sub ledger',
          code: 'UGL002',
        });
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

    return {
      message: 'updated general ledger successfully',
    };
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
      dbTrnx || this.db,
      this.redisService,
      this.idempotencyService,
    );

    return response;
  }
}
