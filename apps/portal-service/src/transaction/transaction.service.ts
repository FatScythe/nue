import { Injectable } from '@nestjs/common';

import {
  AccountProducts,
  DbClient,
  GeneralLedgerRepository,
  LoanDetails,
  RedisService,
  SavingsDetails,
  TransactionRepository,
} from '@libs/database';
import { Calculator, TransferPayload } from '@libs/common';
import { GAccountService, GLedgerService } from '@libs/modules';

@Injectable()
export class TransactionService {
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
    dbTrnx?: DbClient,
  ) {
    const response = await this.gLedgerService.postMultiLegTransfer(
      payload,
      context,
      dbTrnx || this.db,
      this.redisService,
    );

    return response;
  }
}
