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
import { ParseUUID, type PortalReqUser } from '@libs/common';
import { GetAccountTransactionDto, GetTransactionDto } from '@libs/common/dto';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { AccountGlTransferDto, AccountToAccountTransferDto } from './dto';
import { TransactionService } from './transaction.service';

@Controller('transactions')
export class TransactionController {
  constructor(private readonly transactionService: TransactionService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Account, 'view')
  async getTransactions(
    @GetUser() user: PortalReqUser,
    @Query() query: GetTransactionDto,
  ) {
    return this.transactionService.getTransactions(query, user);
  }

  @Get(':accountId')
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Account, 'view')
  async getAccountTransactions(
    @Param('accountId', ParseUUID) accountId: string,
    @GetUser() user: PortalReqUser,
    @Query() query: GetAccountTransactionDto,
  ) {
    return this.transactionService.getAccountTransaction({
      accountId,
      query,
      user,
    });
  }

  @Post('account-to-account')
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Account, 'create')
  async transferAccountToAccount(
    @GetUser() user: PortalReqUser,
    @Body() dto: AccountToAccountTransferDto,
  ) {
    return this.transactionService.transferAccountToAccount(dto, user);
  }

  @Post('gl')
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Account, 'create')
  async transferBetweenAccountAndGl(
    @GetUser() user: PortalReqUser,
    @Body() dto: AccountGlTransferDto,
  ) {
    return this.transactionService.transferBetweenAccountAndGl(dto, user);
  }
}
