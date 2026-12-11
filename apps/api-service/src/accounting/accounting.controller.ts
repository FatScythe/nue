import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiSecurity, ApiTags } from '@nestjs/swagger';

import { Resources } from '@libs/database';
import { ParseUUID, type CoreReqUser } from '@libs/common';
import {
  GetGlAccountsQueryDto,
  GetGlTransactionsQueryDto,
} from '@libs/common/dto';

import {
  ApiSuccessResponseData,
  GetUser,
  Permissions,
  Scope,
} from '../common/decorator';
import { AccountingService } from './accounting.service';
import {
  GlAccountItemRespDto,
  PaginatedGlAccountsRespDto,
  PaginatedGlTransactionsRespDto,
} from './dto';

@ApiTags('Accounting')
@ApiSecurity('bearer-token')
@Scope(Resources.Ledger)
@Controller('accountings')
export class AccountingController {
  constructor(private readonly accountingService: AccountingService) {}

  // @Post('create-gl')
  // @Permissions('ledger:create')
  // @HttpCode(HttpStatus.CREATED)
  // @ApiOperation({ summary: 'Create a general ledger account' })
  // @ApiSuccessResponseData(CreateGlAccountRespDto, {
  //   status: HttpStatus.CREATED,
  //   description: 'Created general ledger sucessfully',
  // })
  // async createGlAccount(
  //   @GetUser() user: CoreReqUser,
  //   @Body() dto: CreateGlAccountDto,
  // ) {
  //   return this.accountingService.createGlAccount(dto, user);
  // }

  @Get('gls')
  @Permissions('ledger:read')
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
  @Permissions('ledger:read')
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

  @Get('gls/:glId/transactions')
  @Permissions('ledger:read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'List journal transactions for a general ledger account (API)',
  })
  @ApiParam({
    name: 'glId',
    description: 'General ledger UUID v7',
    example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a',
  })
  @ApiSuccessResponseData(PaginatedGlTransactionsRespDto, {
    status: HttpStatus.OK,
    description: 'Fetched general ledger transactions successfully',
  })
  async getGlTransactions(
    @GetUser() user: CoreReqUser,
    @Param('glId', ParseUUID) glId: string,
    @Query() query: GetGlTransactionsQueryDto,
  ) {
    return this.accountingService.getGlTransactions({ glId, query, user });
  }

  // @Patch('gls/:glId')
  // @Permissions('ledger:update')
  // @HttpCode(HttpStatus.OK)
  // @ApiOperation({ summary: 'Update a general ledger account' })
  // @ApiParam({
  //   name: 'glId',
  //   description: 'General ledger UUID',
  //   example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a',
  // })
  // @ApiSuccessResponseData(GlAccountItemRespDto, {
  //   status: HttpStatus.OK,
  //   description: 'Updated general ledger successfully',
  // })
  // async updateGl(
  //   @GetUser() user: CoreReqUser,
  //   @Param('glId', ParseUUID) glId: string,
  //   @Body() dto: UpdateGlAccountDto,
  // ) {
  //   return this.accountingService.updateGl({ glId, dto, user });
  // }
}
