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
import { ParseUUID, type PortalReqUser } from '@libs/common';
import {
  GetGlAccountsQueryDto,
  GetGlTransactionsQueryDto,
  UpdateGlAccountDto,
} from '@libs/common/dto';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { AccountingService } from './accounting.service';
import { CreatePortalGlAccountDto } from './dto';

@Controller('accountings')
export class AccountingController {
  constructor(private readonly accountingService: AccountingService) {}

  @Post('create-gl')
  @Authorize(Resources.Ledger, 'create')
  @HttpCode(HttpStatus.CREATED)
  async createGlAccount(
    @GetUser() user: PortalReqUser,
    @Body() dto: CreatePortalGlAccountDto,
  ) {
    return this.accountingService.createGlAccount(dto, user);
  }

  @Get('gls')
  @Authorize(Resources.Ledger, 'view')
  @HttpCode(HttpStatus.OK)
  async getAccountGls(
    @GetUser() user: PortalReqUser,
    @Query() query: GetGlAccountsQueryDto,
  ) {
    return this.accountingService.getGls(query, user);
  }

  @Get('gls/:glId')
  @Authorize(Resources.Ledger, 'view')
  @HttpCode(HttpStatus.OK)
  async getSingleGl(
    @GetUser() user: PortalReqUser,
    @Param('glId', ParseUUID) glId: string,
  ) {
    return this.accountingService.getSingleGl(glId, user);
  }

  @Get('gls/:glId/transactions')
  @Authorize(Resources.Ledger, 'view')
  @HttpCode(HttpStatus.OK)
  async getTransactions(
    @GetUser() user: PortalReqUser,
    @Query() query: GetGlTransactionsQueryDto,

    @Param('glId', ParseUUID) glId: string,
  ) {
    return this.accountingService.getGlTransactions({ glId, query, user });
  }

  @Patch('gls/:glId')
  @Authorize(Resources.Ledger, 'edit')
  @HttpCode(HttpStatus.OK)
  async updateGl(
    @GetUser() user: PortalReqUser,
    @Param('glId', ParseUUID) glId: string,
    @Body() dto: UpdateGlAccountDto,
  ) {
    return this.accountingService.updateGl({ glId, dto, user });
  }
}
