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
  GetAccountLiensQueryDto,
  GetLiensQueryDto,
  PlaceLienDto,
} from '@libs/common/dto';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { LienService } from './lien.service';

@Controller('liens')
export class LienController {
  constructor(private readonly lienService: LienService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Lien, 'view')
  async getAllLien(
    @GetUser() user: PortalReqUser,
    @Query() query: GetLiensQueryDto,
  ) {
    return this.lienService.getAllLien(query, user);
  }

  @Get('account/:accountId')
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Lien, 'view')
  async getAccountLien(
    @GetUser() user: PortalReqUser,
    @Param('accountId', ParseUUID) accountId: string,
    @Query() query: GetAccountLiensQueryDto,
  ) {
    return this.lienService.getAccountLien({ accountId, query, user });
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Lien, 'view')
  async getSingleLien(
    @GetUser() user: PortalReqUser,
    @Param('id', ParseUUID) lienId: string,
  ) {
    return this.lienService.getSingleLien(lienId, user);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Authorize(Resources.Lien, 'create')
  async placeLien(@GetUser() user: PortalReqUser, @Body() dto: PlaceLienDto) {
    return this.lienService.placeLien(dto, user);
  }

  @Patch(':id/release')
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Lien, 'deactivate')
  async releaseLien(
    @GetUser() user: PortalReqUser,
    @Param('id', ParseUUID) lienId: string,
  ) {
    return this.lienService.releaseLien(lienId, user);
  }
}
