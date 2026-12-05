import { Injectable } from '@nestjs/common';

import { plainToInstance } from 'class-transformer';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import {
  AccountProducts,
  AccountProductType,
  Accounts,
  GeneralLedgerRepository,
  GeneralLedgers,
  GlStatus,
  LoanDetails,
  RedisService,
  SavingsDetails,
  TransactionRepository,
} from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';
//libs...
import {
  Calculator,
  isDefined,
  TransferPayload,
  type CoreReqUser,
} from '@libs/common';
import { GAccountService, GLedgerService } from '@libs/modules';

import { ApiErrorCode } from '../common/enums';
import { ApiException } from '../common/exception';
import {
  AccountGlTransferDto,
  AccountToAccountTransferDto,
  TransferDirection,
  TransferResp,
} from './dto';

@Injectable()
export class TransactionService {
  private readonly DP = 2;

  constructor(
    private readonly transactionRepo: TransactionRepository,
    private readonly generalLedgerRepo: GeneralLedgerRepository,
    private readonly calc: Calculator,
    private readonly gLedgerService: GLedgerService,
    private readonly gAccountService: GAccountService,
    private readonly redisService: RedisService,
  ) {}

  private get db() {
    return this.transactionRepo.dbClient;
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
      accountProducts?: (typeof AccountProducts.$inferSelect)[];
      accountDetails?: Array<
        typeof LoanDetails.$inferSelect | typeof SavingsDetails.$inferSelect
      >;
    },
    opts?: { dbTrnx?: NodePgDatabase<typeof schema> },
  ) {
    const response = await this.gLedgerService.postMultiLegTransfer(
      payload,
      context,
      opts?.dbTrnx || this.db,
      this.redisService,
    );

    return response;
  }

  async transferAccountToAccount(
    dto: AccountToAccountTransferDto,
    user: CoreReqUser,
  ) {
    const { tenantId, id: userId, officeId } = user;

    if (dto.senderAccountId === dto.receiverAccountId) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'sender and receiver accounts must be different',
        { error_code: 'TAA001' },
      );
    }

    const senderAcc = await this.db.query.Accounts.findFirst({
      where: and(
        eq(Accounts.id, dto.senderAccountId),
        eq(Accounts.tenantId, tenantId!),
      ),
    });

    // balance pre-check against total deduction (transfer amount + fee)
    const feeAmountMajor = dto.fee || '0';
    const amountMajor = dto.amount;
    const totalDeductionMajor = this.calc.add(amountMajor, feeAmountMajor);

    if (!senderAcc) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'invalid sender account',
        { error_code: 'TAA001' },
      );
    }

    if (isDefined<number>(officeId) && senderAcc.officeId !== officeId) {
      throw new ApiException(
        ApiErrorCode.AccessForbidden,
        'account does not belong to the specified office',
        {
          error_code: 'OFFICE_ACCESS_DENIED',
        },
      );
    }

    // validates existence, status, PND restriction, and available balance against total deduction
    this.gAccountService.assertPostingAllowed({
      account: senderAcc,
      amountMinor: this.calc.toMinor(totalDeductionMajor),
      entryType: 'debit',
    });

    // conditionally query details table ONLY if a fee is applied
    let feeGlId;

    if (this.calc.isGreaterThan(feeAmountMajor, '0')) {
      if (senderAcc.type === AccountProductType.Savings) {
        const details = await this.db.query.SavingsDetails.findFirst({
          columns: { feeIncomeGlAccountId: true },
          where: and(
            eq(SavingsDetails.accountId, senderAcc.id),
            eq(SavingsDetails.tenantId, tenantId!),
          ),
        });
        feeGlId = details?.feeIncomeGlAccountId;
      } else if (senderAcc.type === AccountProductType.Loan) {
        const details = await this.db.query.LoanDetails.findFirst({
          columns: { feeIncomeGlAccountId: true },
          where: and(
            eq(LoanDetails.accountId, senderAcc.id),
            eq(LoanDetails.tenantId, tenantId!),
          ),
        });
        feeGlId = details?.feeIncomeGlAccountId;
      }

      if (!feeGlId) {
        throw new ApiException(
          ApiErrorCode.BadRequest,
          `sender ${senderAcc.type} account has no configured fee income GL`,
          { error_code: 'TAA03' },
        );
      }
    }

    const { transactionId, journalId } = await this.postMultiLegTransfer(
      {
        comments:
          dto.narration ||
          `fund transfer from accountId ${dto.senderAccountId} to ${dto.receiverAccountId}`,
        credits: [{ accountId: dto.receiverAccountId, amountMajor }],
        debits: [{ accountId: dto.senderAccountId, amountMajor }],
        operationType: 'debit',
        referenceNumber: dto.reference,
        ...(feeGlId && { fee: { amountMajor: feeAmountMajor, glId: feeGlId } }),
      },
      {
        officeId: officeId ?? senderAcc.officeId,
        tenantId: senderAcc.tenantId,
        userId,
      },
    );

    return {
      message: 'transfer completed successfully',
      data: plainToInstance(TransferResp, {
        transactionId,
        journalId,
      }),
    };
  }

  async transferBetweenAccountAndGl(
    dto: AccountGlTransferDto,
    user: CoreReqUser,
  ) {
    const { tenantId, id: userId, officeId } = user;
    const isAccountToGl = dto.direction === TransferDirection.AccountToGl;
    const amountMajor = dto.amount;

    // validate target GL account existence and direct booking permission...
    const targetGl = await this.generalLedgerRepo.findOne({
      where: and(
        eq(GeneralLedgers.code, dto.glAccountCode),
        eq(GeneralLedgers.tenantId, tenantId!),
      ),
      selectFn: (gl) => ({
        id: gl.id,
        code: gl.code,
        name: gl.name,
        status: gl.status,
        allowDirectBooking: gl.allowDirectBooking,
      }),
    });

    if (!targetGl) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'invalid target general ledger',
        { error_code: 'TAG001' },
      );
    }

    if (!targetGl.allowDirectBooking) {
      throw new ApiException(
        ApiErrorCode.BadRequest,
        'direct booking not allowed for target gl',
        { error_code: 'TAG002' },
      );
    }
    if (targetGl.status !== GlStatus.Active) {
      throw new ApiException(ApiErrorCode.BadRequest, 'inactive target gl', {
        error_code: 'TAG003',
      });
    }

    // retrieve customer account...
    const account = await this.db.query.Accounts.findFirst({
      columns: {
        id: true,
        bookBalance: true,
        lienAmount: true,
        status: true,
        restrictionReason: true,
        postNoCredit: true,
        postNoDebit: true,
        officeId: true,
        tenantId: true,
        type: true,
      },
      where: and(
        eq(Accounts.id, dto.accountId),
        eq(Accounts.tenantId, tenantId!),
      ),
    });

    if (!account) {
      throw new ApiException(ApiErrorCode.InvalidAccount, 'account not found', {
        error_code: 'TAG004',
      });
    }

    // balance check if debiting customer account...
    if (isAccountToGl) {
      // validates existence, status, PND restriction, and available balance against total deduction...
      this.gAccountService.assertPostingAllowed({
        account,
        amountMinor: this.calc.toMinor(amountMajor),
        entryType: 'debit',
      });

      if (isDefined<number>(officeId) && account.officeId !== officeId) {
        throw new ApiException(
          ApiErrorCode.AccessForbidden,
          'account does not belong to the specified office',
          {
            error_code: 'OFFICE_ACCESS_DENIED',
          },
        );
      }
    }

    // build leg payload and delegate posting...
    const comments = (
      dto.narration || `gl transfer for account ${account.id}`
    ).toLowerCase();

    const { journalId, transactionId } = await this.postMultiLegTransfer(
      {
        comments,
        credits: isAccountToGl
          ? [{ glAccountId: targetGl.id, amountMajor }]
          : [],
        debits: isAccountToGl
          ? []
          : [{ glAccountId: targetGl.id, amountMajor }],
        customerAccounts: [{ accountId: account.id, amountMajor }],
        operationType: isAccountToGl ? 'debit' : 'credit',
        referenceNumber: dto.reference,
      },
      {
        officeId: officeId ?? account.officeId,
        tenantId: account.tenantId,
        userId,
      },
    );

    return {
      message: 'transfer completed successfully',
      data: plainToInstance(TransferResp, {
        journalId,
        transactionId,
      }),
    };
  }
}
