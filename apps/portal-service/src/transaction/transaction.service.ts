import { Injectable } from '@nestjs/common';

import { isUUID, length } from 'class-validator';
import { and, desc, eq, ilike, isNull, or } from 'drizzle-orm';

import {
  AccountProductType,
  AccountRepository,
  Accounts,
  GeneralLedgerRepository,
  GeneralLedgers,
  GlStatus,
  LoanDetails,
  SavingsDetails,
  TransactionRepository,
  Transactions,
} from '@libs/database';
import {
  calculatePaginationMeta,
  Calculator,
  containsSpecialChars,
  CoreException,
  emptyPaginatedResponse,
  isDefined,
  PortalReqUser,
} from '@libs/common';
import { GetAccountTransactionDto, GetTransactionDto } from '@libs/common/dto';
import {
  GAccountService,
  GOfficeService,
  TransferDirection,
} from '@libs/modules';

import { AccountingService } from '../accounting/accounting.service';
import {
  throwBadRequest,
  throwNotFound,
  throwOfficeAccessDenied,
} from '../common/exceptions';
import { AccountGlTransferDto, AccountToAccountTransferDto } from './dto';

@Injectable()
export class TransactionService {
  private readonly DP = 2;

  constructor(
    private readonly transactionRepo: TransactionRepository,
    private readonly accountRepo: AccountRepository,
    private readonly glRepo: GeneralLedgerRepository,
    private readonly calc: Calculator,
    private readonly gAccountService: GAccountService,
    private readonly gOfficeService: GOfficeService,
    private readonly accountingService: AccountingService,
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
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;
    const officeId = user.officeId;

    const page = Number(query.page ?? '1');
    const limit = Number(query?.limit ?? '10');
    const offset = (page - 1) * limit;

    const account = await this.accountRepo.findOne({
      where: and(eq(Accounts.id, accountId), eq(Accounts.tenantId, tenantId)),
      selectFn: (account) => ({ officeId: account.officeId }),
    });

    if (!account) {
      throwNotFound('Account not found', 'GAT001');
    }

    if (isDefined<number>(officeId) && account.officeId !== officeId) {
      throwOfficeAccessDenied(
        'Account does not belong to the specified office',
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

    const data = transactions.map((trnx) => {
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

    return {
      data,
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async getTransactions(query: GetTransactionDto, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const userId = user.sub;
    const userOfficeId = user.officeId;

    let queryOfficeId = query?.officeId ?? null;

    if (queryOfficeId) {
      try {
        await this.gOfficeService.assertUserCanManageOffices({
          tenantId,
          userId,
          targetOfficeIds: [queryOfficeId],
        });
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
      return emptyPaginatedResponse(page, limit);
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
        return emptyPaginatedResponse(page, limit);
      }

      const account = await this.accountRepo.findOne({
        selectFn: (account) => ({ id: account.id }),
        where: and(
          eq(Accounts.accountNumber, rawAccountNumber),
          eq(Accounts.tenantId, tenantId),
        ),
      });

      if (!account?.id) {
        return emptyPaginatedResponse(page, limit);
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

    const data = transactions.map((trnx) => {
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

    return {
      data,
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async transferAccountToAccount({
    dto,
    user,
    requestPath,
    idempotencyKey,
  }: {
    dto: AccountToAccountTransferDto;
    user: PortalReqUser;
    requestPath: string;
    idempotencyKey?: string;
  }) {
    const { tenantId, sub: userId, officeId } = user;

    if (dto.senderAccountId === dto.receiverAccountId) {
      throwBadRequest(
        'Sender and Receiver accounts must be different',
        'TAA001',
      );
    }

    const senderAcc = await this.accountRepo.findOne({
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
      throwBadRequest('Invalid sender account', 'TAA002');
    }

    if (isDefined<number>(officeId) && senderAcc.officeId !== officeId) {
      throwOfficeAccessDenied(
        'Account does not belong to the specified office',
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
    let loanDetail: typeof LoanDetails.$inferSelect | null = null;
    let savingsDetail: typeof SavingsDetails.$inferSelect | null = null;

    if (this.calc.isGreaterThan(feeAmountMajor, '0')) {
      if (senderAcc.type === AccountProductType.Savings) {
        savingsDetail = await this.accountRepo.findOneSavingsDetail({
          where: and(
            eq(SavingsDetails.accountId, senderAcc.id),
            eq(SavingsDetails.tenantId, tenantId!),
          ),
        });

        feeGlId = savingsDetail?.feeIncomeGlAccountId;
      } else if (senderAcc.type === AccountProductType.Loan) {
        loanDetail = await await this.accountRepo.findOneLoanDetail({
          where: and(
            eq(LoanDetails.accountId, senderAcc.id),
            eq(LoanDetails.tenantId, tenantId!),
          ),
        });

        feeGlId = loanDetail?.feeIncomeGlAccountId;
      }

      if (!feeGlId) {
        throwBadRequest(
          `sender ${senderAcc.type} account has no configured fee income GL`,
          'TAA03',
        );
      }
    }

    await this.accountingService.postMultiLegTransfer(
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
        requestPath,
        idempotencyKey,
      },
    );

    return {
      message: 'transfer completed successfully',
    };
  }

  async transferBetweenAccountAndGl({
    dto,
    user,
    requestPath,
    idempotencyKey,
  }: {
    dto: AccountGlTransferDto;
    user: PortalReqUser;
    requestPath: string;
    idempotencyKey?: string;
  }) {
    const { tenantId, sub: userId, officeId } = user;
    const isAccountToGl = dto.direction === TransferDirection.AccountToGl;
    const amountMajor = dto.amount;

    // validate target GL account existence and direct booking permission...
    const targetGl = await this.glRepo.findOne({
      selectFn: (table) => ({
        id: table.id,
        code: table.code,
        name: table.name,
        status: table.status,
        allowDirectBooking: table.allowDirectBooking,
      }),
      where: and(
        eq(GeneralLedgers.id, dto.glAccountId),
        eq(GeneralLedgers.tenantId, tenantId!),
      ),
    });

    if (!targetGl) {
      throwBadRequest('Invalid target general ledger', 'TAG001');
    }

    if (!targetGl.allowDirectBooking) {
      throwBadRequest('Direct booking not allowed for target gl', 'TAG002');
    }
    if (targetGl.status !== GlStatus.Active) {
      throwBadRequest('Inactive target gl', 'TAG003');
    }

    // retrieve customer account...
    const account = await this.accountRepo.findOne({
      where: and(
        eq(Accounts.id, dto.accountId),
        eq(Accounts.tenantId, tenantId!),
      ),
    });

    if (!account) {
      throwNotFound('Account not found', 'TAG004');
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
        throwOfficeAccessDenied(
          'Account does not belong to the specified office',
        );
      }
    }

    // build leg payload and delegate posting...
    const comments = (
      dto.narration || `gl transfer for account ${account.id}`
    ).toLowerCase();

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
        requestPath,
        idempotencyKey,
      },
    );

    return {
      message: 'transfer completed successfully',
    };
  }
}
