import { Injectable } from '@nestjs/common';

import {
  AccountProductType,
  AccountRepository,
  DBTransaction,
} from '@libs/database';
import { PortalReqUser } from '@libs/common';
import {
  ApproveLoanDto,
  CalculateLoanRepaymentDto,
  CalculateLoanRepaymentRespDto,
  CreateLoanAccountDto,
  DeclineLoanDto,
  DisburseLoanDto,
  GetAccountsQueryDto,
  UpdateLoanDetailsDto,
} from '@libs/common/dto';
import { GLoanService } from '@libs/modules';

import { AccountService } from '../account/account.service';
import { AccountingService } from '../accounting/accounting.service';

@Injectable()
export class LoanService {
  private readonly DP = 2;

  constructor(
    private readonly accountService: AccountService,
    private readonly accountRepo: AccountRepository,
    private readonly accountingService: AccountingService,
    private readonly gLoanService: GLoanService,
  ) {}

  private get db() {
    return this.accountRepo.dbClient;
  }

  private toActor(user: PortalReqUser) {
    return {
      tenantId: user.tenantId!,
      officeId: user.officeId,
      userId: user.sub,
    };
  }

  async createLoanAccount(dto: CreateLoanAccountDto, user: PortalReqUser) {
    return await this.accountService.createLoanAccount(dto, user);
  }

  async getLoanAccounts(query: GetAccountsQueryDto, user: PortalReqUser) {
    return await this.accountService.getAccounts(
      { ...query, type: AccountProductType.Loan },
      user,
    );
  }

  async getSingleLoan(accountId: string, user: PortalReqUser) {
    const data = await this.gLoanService.getSingleLoanData(
      {
        accountId,
        actor: this.toActor(user),
      },
      this.db,
    );

    return data;
  }

  async getLoanAccountDetails(
    {
      accountId,
      tenantId,
      officeId,
    }: { accountId: string; tenantId: number; officeId: number | null },
    tx?: DBTransaction,
  ) {
    return this.gLoanService.getLoanAccountDetails(
      { accountId, tenantId, officeId },
      tx ?? this.db,
    );
  }

  getLoanSchedule(
    dto: CalculateLoanRepaymentDto,
  ): CalculateLoanRepaymentRespDto {
    return this.gLoanService.getLoanSchedule(dto);
  }

  calculateLoanRepayment(dto: any) {
    return this.gLoanService.calculateLoanRepayment(dto);
  }

  async approveLoan({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: ApproveLoanDto;
    user: PortalReqUser;
  }) {
    await this.gLoanService.approveLoan(
      {
        accountId,
        dto,
        actor: this.toActor(user),
      },
      this.db,
    );

    return {
      message: 'Loan application approved successfully',
    };
  }

  async declineLoan({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: DeclineLoanDto;
    user: PortalReqUser;
  }) {
    await this.gLoanService.declineLoan(
      {
        accountId,
        dto,
        actor: this.toActor(user),
      },
      this.db,
    );

    return {
      message: 'Loan application declined successfully',
    };
  }

  async undoApproval(accountId: string, user: PortalReqUser) {
    await this.gLoanService.undoApproval(
      {
        accountId,
        actor: this.toActor(user),
      },
      this.db,
    );

    return {
      message: 'Loan approval decision successfully reverted',
    };
  }

  async updateLoanDetails({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: UpdateLoanDetailsDto;
    user: PortalReqUser;
  }) {
    await this.gLoanService.updateLoanDetails(
      {
        accountId,
        dto,
        actor: this.toActor(user),
      },
      this.db,
    );

    return {
      message: 'Loan account details updated successfully',
    };
  }

  async disburseLoan({
    accountId,
    dto,
    user,
    requestPath,
    idempotencyKey,
  }: {
    accountId: string;
    dto: DisburseLoanDto;
    user: PortalReqUser;
    requestPath;
    idempotencyKey?: string;
  }) {
    const actor = this.toActor(user);
    const preDisbursementData = await this.gLoanService.prepareDisbursement(
      {
        accountId,
        dto,
        actor,
      },
      this.db,
    );

    await this.db.transaction(async (tx) => {
      await this.accountingService.postMultiLegTransfer(
        preDisbursementData.transferInput,
        {
          officeId: preDisbursementData.accountData.officeId!,
          tenantId: preDisbursementData.accountData.tenantId!,
          userId: actor.userId,
          requestPath,
          idempotencyKey,
        },
        tx,
      );

      await this.gLoanService.finalizeDisbursement(
        tx,
        preDisbursementData,
        actor.userId,
      );
    });

    return {
      message: 'Loan disbursed successfully',
    };
  }
}
