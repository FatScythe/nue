import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import { Resources } from '@libs/database';
import { ParseUUID, RequestPath, type PortalReqUser } from '@libs/common';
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
import { IdempotencyKey } from '@libs/idempotency';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { LoanService } from './loan.service';

@Controller('loans')
export class LoanController {
  constructor(private readonly loanService: LoanService) {}

  @Authorize(Resources.Loan, 'create')
  @Post('')
  @HttpCode(HttpStatus.CREATED)
  createLoanAccount(
    @Body() dto: CreateLoanAccountDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.loanService.createLoanAccount(dto, user);
  }

  @Authorize(Resources.Loan, 'view')
  @Post('schedule')
  @HttpCode(HttpStatus.OK)
  calculateLoanRepaymentSchedule(
    @Body() dto: CalculateLoanRepaymentDto,
  ): CalculateLoanRepaymentRespDto {
    return this.loanService.getLoanSchedule(dto);
  }

  @Authorize(Resources.Loan, 'view')
  @Get()
  @HttpCode(HttpStatus.OK)
  getLoanAccounts(
    @Query() query: GetAccountsQueryDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.loanService.getLoanAccounts(query, user);
  }

  @Authorize(Resources.Loan, 'view')
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  getSingleLoan(
    @Param('id', ParseUUID) accountId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.loanService.getSingleLoan(accountId, user);
  }

  @Authorize(Resources.Loan, 'approve')
  @Patch(':id/approve')
  @HttpCode(HttpStatus.OK)
  approveLoan(
    @Param('id', ParseUUID) accountId: string,
    @Body() dto: ApproveLoanDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.loanService.approveLoan({ accountId, dto, user });
  }

  @Authorize(Resources.Loan, 'approve')
  @Patch(':id/decline')
  @HttpCode(HttpStatus.OK)
  declineLoan(
    @Param('id', ParseUUID) accountId: string,
    @Body() dto: DeclineLoanDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.loanService.declineLoan({ accountId, dto, user });
  }

  @Authorize(Resources.Loan, 'approve')
  @Patch(':id/undo-approval')
  @HttpCode(HttpStatus.OK)
  undoApproval(
    @Param('id', ParseUUID) accountId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.loanService.undoApproval(accountId, user);
  }

  @Authorize(Resources.Loan, 'edit')
  @Patch(':id/update')
  @HttpCode(HttpStatus.OK)
  updateLoanDetails(
    @Param('id', ParseUUID) accountId: string,
    @Body() dto: UpdateLoanDetailsDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.loanService.updateLoanDetails({ accountId, dto, user });
  }

  @Authorize(Resources.Loan, 'disburse')
  @Patch(':id/disburse')
  @HttpCode(HttpStatus.OK)
  disburseLoan(
    @Param('id', ParseUUID) accountId: string,
    @Body() dto: DisburseLoanDto,
    @GetUser() user: PortalReqUser,
    @RequestPath() requestPath: string,
    @IdempotencyKey() idempotencyKey?: string,
  ) {
    return this.loanService.disburseLoan({
      accountId,
      dto,
      user,
      requestPath,
      idempotencyKey,
    });
  }
}
