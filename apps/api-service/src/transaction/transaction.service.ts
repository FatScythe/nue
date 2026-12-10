import { Injectable } from '@nestjs/common';

import { plainToInstance } from 'class-transformer';
import { isUUID, length } from 'class-validator';
import { and, desc, eq, ilike, isNull, or } from 'drizzle-orm';

import {
  AccountProductType,
  Accounts,
  GeneralLedgers,
  GlStatus,
  LoanDetails,
  SavingsDetails,
  TransactionRepository,
  Transactions,
} from '@libs/database';
//libs...
import {
  calculatePaginationMeta,
  Calculator,
  containsSpecialChars,
  CoreException,
  emptyPaginatedResponse,
  isDefined,
  type CoreReqUser,
} from '@libs/common';
import { GetAccountTransactionDto, GetTransactionDto } from '@libs/common/dto';
import {
  GAccountService,
  GOfficeService,
  TransferDirection,
} from '@libs/modules';

import { AccountingService } from '../accounting/accounting.service';
import { ApiErrorCode } from '../common/enums';
import { ApiException } from '../common/exception';
import {
  AccountGlTransferDto,
  AccountToAccountTransferDto,
  PaginatedTransactionsRespDto,
  TransactionItemRespDto,
  TransferResp,
} from './dto';

@Injectable()
export class TransactionService {
  private readonly DP = 2;

  constructor(
    private readonly transactionRepo: TransactionRepository,
    private readonly calc: Calculator,
    private readonly accountingService: AccountingService,
    private readonly gAccountService: GAccountService,
    private readonly gOfficeService: GOfficeService,
  ) {}

  private get db() {
    return this.transactionRepo.dbClient;
  }

  async getAccountTransaction({
    accountId,
    query,
    user,
  }: {
    accountId: string;
    query: GetAccountTransactionDto;
    user: CoreReqUser;
  }) {
    const tenantId = user.tenantId!;
    const officeId = user.officeId;

    const page = Number(query.page ?? '1');
    const limit = Number(query?.limit ?? '10');
    const offset = (page - 1) * limit;

    const [account] = await this.db
      .select({ officeId: Accounts.officeId })
      .from(Accounts)
      .where(
        and(
          eq(Accounts.id, accountId),
          eq(Accounts.tenantId, tenantId),
          isNull(Accounts.deletedAt),
        ),
      );

    if (!account) {
      throw new ApiException(ApiErrorCode.InvalidAccount, 'account not found');
    }

    if (isDefined<number>(officeId) && account.officeId !== officeId) {
      throw new ApiException(
        ApiErrorCode.AccessForbidden,
        'office access denied',
        { error_code: 'OFFICE_ACCESS_DENIED' },
      );
    }

    const reference = query?.reference?.trim();
    if (reference && containsSpecialChars(reference)) {
      return emptyPaginatedResponse(page, limit);
    }

    const whereClause = [
      eq(Transactions.tenantId, tenantId),
      or(
        eq(Transactions.senderAccountId, accountId),
        eq(Transactions.receiverAccountId, accountId),
      ),
      isNull(Transactions.deletedAt),
    ];

    const narration = query?.narration?.trim();
    if (narration) {
      const pattern = `%${narration}%`;
      whereClause.push(ilike(Transactions.narration, pattern));
    }

    if (reference) {
      const pattern = `%${reference}%`;
      whereClause.push(ilike(Transactions.reference, pattern));
    }

    const [transactions, total] = await this.transactionRepo.findAndCount({
      where: and(...whereClause),
      limit,
      offset,
      orderBy: desc(Transactions.createdAt),
    });

    const data: TransactionItemRespDto[] = transactions.map((trnx) => {
      const {
        amount,
        fee,
        category,
        tenantId: tId,
        deletedAt: _dAt,
        ...rest
      } = trnx;

      return {
        ...rest,
        category: category ?? null,
        amount: this.calc.toMajorStr(amount, this.DP),
        fee: this.calc.toMajorStr(fee, this.DP),
      };
    });

    plainToInstance(PaginatedTransactionsRespDto, {
      data,
      meta: calculatePaginationMeta(total, page, limit),
    });
  }

  async getTransactions(query: GetTransactionDto, user: CoreReqUser) {
    const tenantId = user.tenantId!;
    const userId = user.id;
    const userOfficeId = user.officeId;

    let queryOfficeId = query?.officeId ?? null;

    if (queryOfficeId) {
      try {
        await this.gOfficeService.assertUserCanManageOffices(
          {
            tenantId,
            userId,
            targetOfficeIds: [queryOfficeId],
          },
          this.db,
        );
      } catch (error) {
        if (error instanceof CoreException) {
          queryOfficeId = userOfficeId;
        } else {
          throw error;
        }
      }
    }

    const page = Number(query.page ?? '1');
    const limit = Number(query?.limit ?? '10');
    const offset = (page - 1) * limit;

    const reference = query?.reference?.trim();

    if (reference && containsSpecialChars(reference)) {
      return plainToInstance(
        PaginatedTransactionsRespDto,
        emptyPaginatedResponse(page, limit),
      );
    }

    let resolvedAccountId: string | undefined;
    const rawAccountId = query?.accountId?.trim();
    const rawAccountNumber = query?.accountNumber?.trim();

    if (rawAccountId) {
      if (!isUUID(rawAccountId, 7)) {
        return emptyPaginatedResponse(page, limit);
      }
      resolvedAccountId = rawAccountId;
    } else if (rawAccountNumber) {
      if (!length(rawAccountNumber, 10, 12)) {
        return plainToInstance(
          PaginatedTransactionsRespDto,
          emptyPaginatedResponse(page, limit),
        );
      }

      const [account] = await this.db
        .select({ id: Accounts.id })
        .from(Accounts)
        .where(
          and(
            eq(Accounts.accountNumber, rawAccountNumber),
            eq(Accounts.tenantId, tenantId),
            isNull(Accounts.deletedAt),
          ),
        )
        .limit(1);

      if (!account?.id) {
        return plainToInstance(
          PaginatedTransactionsRespDto,
          emptyPaginatedResponse(page, limit),
        );
      }

      resolvedAccountId = account.id;
    }

    const whereClause = [
      eq(Transactions.tenantId, tenantId),
      isNull(Transactions.deletedAt),
    ];

    if (resolvedAccountId) {
      whereClause.push(
        or(
          eq(Transactions.senderAccountId, resolvedAccountId),
          eq(Transactions.receiverAccountId, resolvedAccountId),
        )!,
      );
    }

    if (reference) {
      const pattern = `%${reference}%`;
      whereClause.push(ilike(Transactions.reference, pattern));
    }

    const narration = query?.narration?.trim();
    if (narration) {
      const pattern = `%${narration}%`;
      whereClause.push(ilike(Transactions.narration, pattern));
    }

    const [transactions, total] = await this.transactionRepo.findAndCount({
      where: and(...whereClause),
      limit,
      offset,
      orderBy: desc(Transactions.createdAt),
    });

    const data: TransactionItemRespDto[] = transactions.map((trnx) => {
      const {
        amount,
        fee,
        category,
        tenantId: tId,
        deletedAt: _dAt,
        ...rest
      } = trnx;

      return {
        ...rest,
        category: category ?? null,
        amount: this.calc.toMajorStr(amount, this.DP),
        fee: this.calc.toMajorStr(fee, this.DP),
      };
    });

    return plainToInstance(PaginatedTransactionsRespDto, {
      data,
      meta: calculatePaginationMeta(total, page, limit),
    });
  }

  // /**
  //  * Executes a multi-leg double-entry general ledger and account transfer.
  //  * Validates payload item limits, balanced debit/credit sums, account existence,
  //  * direct GL booking permissions, and sufficient available balances with row-level locking.
  //  * */
  // async postMultiLegTransfer(
  //   payload: TransferPayload,
  //   context: {
  //     userId: string;
  //     officeId: number;
  //     tenantId: number;
  //     accountProducts?: (typeof AccountProducts.$inferSelect)[];
  //     accountDetails?: Array<
  //       typeof LoanDetails.$inferSelect | typeof SavingsDetails.$inferSelect
  //     >;
  //   },
  //   opts?: { dbTrnx?: NodePgDatabase<typeof schema> },
  // ) {
  //   const response = await this.gLedgerService.postMultiLegTransfer(
  //     payload,
  //     context,
  //     opts?.dbTrnx || this.db,
  //     this.redisService,
  //   );

  //   return response;
  // }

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

    const [senderAcc] = await this.db
      .select()
      .from(Accounts)
      .where(
        and(
          eq(Accounts.id, dto.senderAccountId),
          eq(Accounts.tenantId, tenantId!),
        ),
      )
      .limit(1);

    // balance pre-check against total deduction (transfer amount + fee)
    const feeAmountMajor = dto.fee || '0';
    const amountMajor = dto.amount;
    const totalDeductionMajor = this.calc.add(amountMajor, feeAmountMajor);

    if (!senderAcc) {
      throw new ApiException(
        ApiErrorCode.InvalidAccount,
        'invalid sender account',
        { error_code: 'TAA002' },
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
        const [details] = await this.db
          .select({ feeIncomeGlAccountId: SavingsDetails.feeIncomeGlAccountId })
          .from(SavingsDetails)
          .where(
            and(
              eq(SavingsDetails.accountId, senderAcc.id),
              eq(SavingsDetails.tenantId, tenantId!),
            ),
          )
          .limit(1);

        feeGlId = details?.feeIncomeGlAccountId;
      } else if (senderAcc.type === AccountProductType.Loan) {
        const [details] = await this.db
          .select({ feeIncomeGlAccountId: LoanDetails.feeIncomeGlAccountId })
          .from(LoanDetails)
          .where(
            and(
              eq(LoanDetails.accountId, senderAcc.id),
              eq(LoanDetails.tenantId, tenantId!),
            ),
          )
          .limit(1);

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

    const { transactionId, journalId } =
      await this.accountingService.postMultiLegTransfer(
        {
          comments:
            dto.narration ||
            `fund transfer from accountId ${dto.senderAccountId} to ${dto.receiverAccountId}`,
          credits: [{ accountId: dto.receiverAccountId, amountMajor }],
          debits: [{ accountId: dto.senderAccountId, amountMajor }],
          operationType: 'debit',
          referenceNumber: dto.reference,
          ...(feeGlId && {
            fee: { amountMajor: feeAmountMajor, glId: feeGlId },
          }),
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
    const [targetGl] = await this.db
      .select({
        id: GeneralLedgers.id,
        code: GeneralLedgers.code,
        name: GeneralLedgers.name,
        status: GeneralLedgers.status,
        allowDirectBooking: GeneralLedgers.allowDirectBooking,
      })
      .from(GeneralLedgers)
      .where(
        and(
          eq(GeneralLedgers.code, dto.glAccountCode),
          eq(GeneralLedgers.tenantId, tenantId!),
        ),
      )
      .limit(1);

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
    const [account] = await this.db
      .select({
        id: Accounts.id,
        bookBalance: Accounts.bookBalance,
        lienAmount: Accounts.lienAmount,
        status: Accounts.status,
        restrictionReason: Accounts.restrictionReason,
        postNoCredit: Accounts.postNoCredit,
        postNoDebit: Accounts.postNoDebit,
        officeId: Accounts.officeId,
        tenantId: Accounts.tenantId,
        type: Accounts.type,
      })
      .from(Accounts)
      .where(
        and(eq(Accounts.id, dto.accountId), eq(Accounts.tenantId, tenantId!)),
      )
      .limit(1);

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

    const { journalId, transactionId } =
      await this.accountingService.postMultiLegTransfer(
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
