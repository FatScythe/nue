import { Injectable } from '@nestjs/common';

import { plainToInstance } from 'class-transformer';

import { AccountRepository, DBTransaction } from '@libs/database';
// libs...
import { ApiReqUser } from '@libs/common';
import {
  ApproveLoanDto,
  CalculateLoanRepaymentDto,
  CalculateLoanRepaymentRespDto,
  CreateLoanAccountDto,
  DeclineLoanDto,
  DisburseLoanDto,
  UpdateLoanDetailsDto,
} from '@libs/common/dto';
import { GLoanService } from '@libs/modules';

import { AccountService } from '../account/account.service';
import { AccountingService } from '../accounting/accounting.service';
import { GenericRespDto } from '../common/dto';
import { ICalculateLoanRepayment } from '../common/types';
import { SingleLoanRespDto } from './dto';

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

  private toActor(user: ApiReqUser) {
    return {
      tenantId: user.tenantId!,
      officeId: user.officeId,
      userId: user.id,
    };
  }

  async createLoanAccount(dto: CreateLoanAccountDto, user: ApiReqUser) {
    return await this.accountService.createLoanAccount(dto, user);
  }

  async getSingleLoan(
    accountId: string,
    user: ApiReqUser,
    tx?: DBTransaction,
  ): Promise<SingleLoanRespDto> {
    const data = await this.gLoanService.getSingleLoanData(
      {
        accountId,
        actor: this.toActor(user),
      },
      tx,
    );

    return plainToInstance(SingleLoanRespDto, data);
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
      tx,
    );
  }

  getLoanSchedule(
    dto: CalculateLoanRepaymentDto,
  ): CalculateLoanRepaymentRespDto {
    const schedule = this.gLoanService.getLoanSchedule(dto);
    return plainToInstance(CalculateLoanRepaymentRespDto, schedule);
  }

  calculateLoanRepayment(dto: ICalculateLoanRepayment) {
    return this.gLoanService.calculateLoanRepayment(dto);
  }

  async approveLoan({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: ApproveLoanDto;
    user: ApiReqUser;
  }) {
    await this.gLoanService.approveLoan(
      {
        accountId,
        dto,
        actor: this.toActor(user),
      },
      undefined,
    );

    return plainToInstance(GenericRespDto, {
      message: 'loan application approved successfully',
    });
  }

  async declineLoan({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: DeclineLoanDto;
    user: ApiReqUser;
  }) {
    await this.gLoanService.declineLoan(
      {
        accountId,
        dto,
        actor: this.toActor(user),
      },
      undefined,
    );

    return plainToInstance(GenericRespDto, {
      message: 'loan application declined successfully',
    });
  }

  async undoApproval(accountId: string, user: ApiReqUser) {
    await this.gLoanService.undoApproval(
      {
        accountId,
        actor: this.toActor(user),
      },
      undefined,
    );

    return plainToInstance(GenericRespDto, {
      message: 'loan approval decision successfully reverted',
    });
  }

  async updateLoanDetails({
    accountId,
    dto,
    user,
  }: {
    accountId: string;
    dto: UpdateLoanDetailsDto;
    user: ApiReqUser;
  }) {
    await this.gLoanService.updateLoanDetails(
      {
        accountId,
        dto,
        actor: this.toActor(user),
      },
      undefined,
    );

    return plainToInstance(GenericRespDto, {
      message: 'loan account details updated successfully',
    });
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
    user: ApiReqUser;
    requestPath;
    idempotencyKey?: string;
  }) {
    const actor = this.toActor(user);
    const prepared = await this.gLoanService.prepareDisbursement(
      {
        accountId,
        dto,
        actor,
      },
      undefined,
    );

    await this.db.transaction(async (tx) => {
      await this.accountingService.postMultiLegTransfer(
        prepared.transferInput,
        {
          officeId: prepared.accountData.officeId!,
          tenantId: prepared.accountData.tenantId!,
          userId: actor.userId,
          requestPath,
          idempotencyKey,
        },
        tx,
      );

      await this.gLoanService.finalizeDisbursement(prepared, actor.userId, tx);
    });

    return plainToInstance(GenericRespDto, {
      message: 'loan disbursed successfully',
    });
  }
}
