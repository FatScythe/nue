import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import { Resources } from '@libs/database';
import { ParseUUID, RequestPath, type PortalReqUser } from '@libs/common';
import {
  AddLoopEntryDto,
  CreateLoanAccountDto,
  CreateSavingsAccountDto,
  GetAccountsQueryDto,
  UpdateAccountDto,
} from '@libs/common/dto';
import { IdempotencyKey } from '@libs/idempotency';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { AccountService } from './account.service';

@Controller('accounts')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Post('savings')
  @Authorize(Resources.Account, 'create')
  createSavingsAccount(
    @Body() dto: CreateSavingsAccountDto,
    @GetUser() user: PortalReqUser,
    @RequestPath() requestPath: string,
    @IdempotencyKey() idempotencyKey?: string,
  ) {
    return this.accountService.createSavingsAccount({
      dto,
      user,
      requestPath,
      idempotencyKey,
    });
  }

  @Post('loan')
  @Authorize(Resources.Account, 'create')
  createLoanAccount(
    @Body() dto: CreateLoanAccountDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountService.createLoanAccount(dto, user);
  }

  @Get()
  @Authorize(Resources.Account, 'view')
  getAllAccounts(
    @Query() query: GetAccountsQueryDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountService.getAccounts(query, user);
  }

  @Get(':accountId')
  @Authorize(Resources.Account, 'view')
  getSingleAccount(
    @Param('accountId', ParseUUID) accountId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountService.getSingleAccount(accountId, user);
  }

  @Patch(':accountId')
  @Authorize(Resources.Account, 'edit')
  updateAccount(
    @Param('accountId', ParseUUID) accountId: string,
    @Body() dto: UpdateAccountDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountService.updateAccount({ accountId, dto, user });
  }

  @Authorize(Resources.Account, 'edit')
  @Post(':id/loop/entries')
  updateCustomerLoopEntries(
    @Param('id', ParseUUID) accountId: string,
    @GetUser() user: PortalReqUser,
    @Body() dto: AddLoopEntryDto,
  ) {
    return this.accountService.addLoopEntry({ accountId, dto, user });
  }
}
