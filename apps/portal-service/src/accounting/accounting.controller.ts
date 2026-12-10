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

import { ParseUUID, type PortalReqUser } from '@libs/common';
import { GetGlAccountsQueryDto, UpdateGlAccountDto } from '@libs/common/dto';

import { GetUser } from '../common/decorators';
import { AccountingService } from './accounting.service';
import { CreatePortalGlAccountDto } from './dto';

@Controller('accountings')
export class AccountingController {
  constructor(private readonly accountingService: AccountingService) {}

  @Post('create-gl')
  @HttpCode(HttpStatus.CREATED)
  async createGlAccount(
    @GetUser() user: PortalReqUser,
    @Body() dto: CreatePortalGlAccountDto,
  ) {
    return this.accountingService.createGlAccount(dto, user);
  }

  @Get('gls')
  @HttpCode(HttpStatus.OK)
  async getAccountGls(
    @GetUser() user: PortalReqUser,
    @Query() query: GetGlAccountsQueryDto,
  ) {
    return this.accountingService.getGls(query, user);
  }

  @Get('gls/:glId')
  @HttpCode(HttpStatus.OK)
  async getSingleGl(
    @GetUser() user: PortalReqUser,
    @Param('glId', ParseUUID) glId: string,
  ) {
    return this.accountingService.getSingleGl(glId, user);
  }

  @Patch('gls/:glId')
  @HttpCode(HttpStatus.OK)
  async updateGl(
    @GetUser() user: PortalReqUser,
    @Param('glId', ParseUUID) glId: string,
    @Body() dto: UpdateGlAccountDto,
  ) {
    return this.accountingService.updateGl({ glId, dto, user });
  }
}
