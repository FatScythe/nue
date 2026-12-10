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
import { ApiOperation, ApiParam, ApiSecurity, ApiTags } from '@nestjs/swagger';

import { Resources } from '@libs/database';
import { ParseUUID, type CoreReqUser } from '@libs/common';
import {
  CreateGlAccountDto,
  GetGlAccountsQueryDto,
  UpdateGlAccountDto,
} from '@libs/common/dto';

import { ApiSuccessResponseData, GetUser, Scope } from '../common/decorator';
import { AccountingService } from './accounting.service';
import {
  CreateGlAccountRespDto,
  GlAccountItemRespDto,
  PaginatedGlAccountsRespDto,
} from './dto';

@ApiTags('Accounting')
@ApiSecurity('bearer-token')
@Scope(Resources.Ledger)
@Controller('accountings')
export class AccountingController {
  constructor(private readonly accountingService: AccountingService) {}

  @Post('create-gl')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a general ledger account' })
  @ApiSuccessResponseData(CreateGlAccountRespDto, {
    status: HttpStatus.CREATED,
    description: 'Created general ledger sucessfully',
  })
  async createGlAccount(
    @GetUser() user: CoreReqUser,
    @Body() dto: CreateGlAccountDto,
  ) {
    return this.accountingService.createGlAccount(dto, user);
  }

  @Get('gls')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'List general ledger accounts with filters and pagination',
  })
  @ApiSuccessResponseData(PaginatedGlAccountsRespDto, {
    status: HttpStatus.OK,
    description: 'Fetched general ledgers successfully',
  })
  async getGls(
    @GetUser() user: CoreReqUser,
    @Query() query: GetGlAccountsQueryDto,
  ) {
    return this.accountingService.getGls(query, user);
  }

  @Get('gls/:glId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get a single general ledger account by ID' })
  @ApiParam({
    name: 'glId',
    description: 'General ledger UUID',
    example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a',
  })
  @ApiSuccessResponseData(GlAccountItemRespDto, {
    status: HttpStatus.OK,
    description: 'Fetched general ledger successfully',
  })
  async getSingleGl(
    @GetUser() user: CoreReqUser,
    @Param('glId', ParseUUID) glId: string,
  ) {
    return this.accountingService.getSingleGl(glId, user);
  }

  @Patch('gls/:glId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a general ledger account' })
  @ApiParam({
    name: 'glId',
    description: 'General ledger UUID',
    example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a',
  })
  @ApiSuccessResponseData(GlAccountItemRespDto, {
    status: HttpStatus.OK,
    description: 'Updated general ledger successfully',
  })
  async updateGl(
    @GetUser() user: CoreReqUser,
    @Param('glId', ParseUUID) glId: string,
    @Body() dto: UpdateGlAccountDto,
  ) {
    return this.accountingService.updateGl({ glId, dto, user });
  }
}
