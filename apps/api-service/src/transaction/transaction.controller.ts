import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';

//libs...
import { ParseUUID, RequestPath, type ApiReqUser } from '@libs/common';
import { GetAccountTransactionDto, GetTransactionDto } from '@libs/common/dto';
import { IdempotencyKey } from '@libs/idempotency';

import {
  ApiSuccessResponseData,
  GetUser,
  Permissions,
} from '../common/decorator';
import {
  AccountGlTransferDto,
  AccountToAccountTransferDto,
  PaginatedTransactionsRespDto,
  TransferResp,
} from './dto';
import { TransactionService } from './transaction.service';

@Controller('transactions')
export class TransactionController {
  constructor(private readonly transactionService: TransactionService) {}

  @Get()
  @Permissions('transaction:read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Fetch all transaction' })
  @ApiSuccessResponseData(PaginatedTransactionsRespDto, {
    status: HttpStatus.OK,
    description: 'Get transactions',
  })
  async getTransactions(
    @Query() query: GetTransactionDto,
    @GetUser() user: ApiReqUser,
  ) {
    return this.transactionService.getTransactions(query, user);
  }

  @Get(':accountId')
  @Permissions('transaction:read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Fetch account transactions' })
  @ApiSuccessResponseData(PaginatedTransactionsRespDto, {
    status: HttpStatus.OK,
    description: 'Get account transactions',
  })
  async getAccountTransaction(
    @Param('accountId', ParseUUID) accountId: string,
    @Query() query: GetAccountTransactionDto,
    @GetUser() user: ApiReqUser,
  ) {
    return this.transactionService.getAccountTransaction({
      accountId,
      query,
      user,
    });
  }

  @Post('account-to-account')
  @Permissions('transaction:transfer')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Transfer funds between two customer accounts' })
  @ApiSuccessResponseData(TransferResp, {
    status: HttpStatus.OK,
    description: 'Transfer completed successfully',
  })
  async transferAccountToAccount(
    @GetUser() user: ApiReqUser,
    @Body() dto: AccountToAccountTransferDto,
    @RequestPath() requestPath: string,
    @IdempotencyKey() idempotencyKey?: string,
  ) {
    return this.transactionService.transferAccountToAccount({
      dto,
      user,
      requestPath,
      idempotencyKey,
    });
  }

  @Post('gl')
  @Permissions('transaction:deposit')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Transfer funds between a customer account and a General Ledger account',
  })
  @ApiSuccessResponseData(TransferResp, {
    status: HttpStatus.OK,
    description: 'Transfer completed successfully',
  })
  async transferBetweenAccountAndGl(
    @GetUser() user: ApiReqUser,
    @Body() dto: AccountGlTransferDto,
    @RequestPath() requestPath: string,
    @IdempotencyKey() idempotencyKey?: string,
  ) {
    return this.transactionService.transferBetweenAccountAndGl({
      dto,
      user,
      requestPath,
      idempotencyKey,
    });
  }
}
