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
import {
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';

import { Resources } from '@libs/database';
//libs...
import { ParseUUID, type CoreReqUser } from '@libs/common';
import {
  GetAccountLiensQueryDto,
  GetLiensQueryDto,
  PlaceLienDto,
} from '@libs/common/dto';

import {
  ApiSuccessResponseData,
  GetUser,
  Permissions,
  Scope,
} from '../common/decorator';
import {
  LienItemRespDto,
  PaginatedLiensRespDto,
  PlaceLienRespDto,
  ReleaseLienRespDto,
} from './dto';
import { LienService } from './lien.service';

@ApiTags('Liens')
@ApiSecurity('bearer-token')
@Scope(Resources.Lien)
@Controller('liens')
export class LienController {
  constructor(private readonly lienService: LienService) {}

  @Get()
  @Permissions('lien:read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List liens with optional filters and pagination' })
  @ApiSuccessResponseData(PaginatedLiensRespDto, {
    status: HttpStatus.OK,
    description: 'Fetched liens successfully',
  })
  async getAllLien(
    @GetUser() user: CoreReqUser,
    @Query() query: GetLiensQueryDto,
  ) {
    return this.lienService.getAllLien(query, user);
  }

  @Get('account/:accountId')
  @Permissions('lien:read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List liens for a specific account' })
  @ApiParam({
    name: 'accountId',
    description: 'Account UUID',
  })
  @ApiSuccessResponseData(PaginatedLiensRespDto, {
    status: HttpStatus.OK,
    description: 'Fetched account liens successfully',
  })
  async getAccountLien(
    @GetUser() user: CoreReqUser,
    @Param('accountId', ParseUUID) accountId: string,
    @Query() query: GetAccountLiensQueryDto,
  ) {
    return this.lienService.getAccountLien({ accountId, query, user });
  }

  @Get(':id')
  @Permissions('lien:read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get a single lien by ID' })
  @ApiParam({
    name: 'id',
    description: 'Lien UUID',
  })
  @ApiSuccessResponseData(LienItemRespDto, {
    status: HttpStatus.OK,
    description: 'Fetched lien successfully',
  })
  async getSingleLien(
    @GetUser() user: CoreReqUser,
    @Param('id', ParseUUID) lienId: string,
  ) {
    return this.lienService.getSingleLien(lienId, user);
  }

  @Post()
  @Permissions('lien:create')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Place a lien/hold on customer available balance' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Lien placed successfully',
  })
  @ApiSuccessResponseData(PlaceLienRespDto, {
    status: HttpStatus.CREATED,
    description: 'Lien placed successfully',
  })
  async placeLien(@GetUser() user: CoreReqUser, @Body() dto: PlaceLienDto) {
    return this.lienService.placeLien(dto, user);
  }

  @Patch(':id/release')
  @Permissions('lien:release')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Release an active lien' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Lien released and funds unlocked',
  })
  @ApiSuccessResponseData(ReleaseLienRespDto, {
    status: HttpStatus.OK,
    description: 'Lien released and funds unlocked',
  })
  async releaseLien(
    @GetUser() user: CoreReqUser,
    @Param('id', ParseUUID) lienId: string,
  ) {
    return this.lienService.releaseLien(lienId, user);
  }
}
