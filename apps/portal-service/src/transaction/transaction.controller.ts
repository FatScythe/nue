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

import { Resources } from '@libs/database';
import { ParseUUID, RequestPath, type PortalReqUser } from '@libs/common';
import { GetAccountTransactionDto, GetTransactionDto } from '@libs/common/dto';
import { IdempotencyKey } from '@libs/idempotency';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { AccountGlTransferDto, AccountToAccountTransferDto } from './dto';
import { TransactionService } from './transaction.service';

@Controller('transactions')
export class TransactionController {
  constructor(private readonly transactionService: TransactionService) {}

  @Get()
  @Authorize(Resources.Transaction, 'view')
  @HttpCode(HttpStatus.OK)
  async getTransactions(
    @Query() query: GetTransactionDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.transactionService.getTransactions(query, user);
  }

  @Get(':accountId')
  @Authorize(Resources.Transaction, 'view')
  @HttpCode(HttpStatus.OK)
  async getAccountTransaction(
    @Param('accountId', ParseUUID) accountId: string,
    @Query() query: GetAccountTransactionDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.transactionService.getAccountTransaction({
      accountId,
      query,
      user,
    });
  }

  @Post('account-to-account')
  @Authorize(Resources.Transaction, 'create')
  @HttpCode(HttpStatus.CREATED)
  async transferAccountToAccount(
    @GetUser() user: PortalReqUser,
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
  @HttpCode(HttpStatus.CREATED)
  @Authorize(Resources.Transaction, 'create')
  async transferBetweenAccountAndGl(
    @GetUser() user: PortalReqUser,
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
