import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import { Resources } from '@libs/database';
import { type PortalReqUser } from '@libs/common';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import {
  CreateOfficeDto,
  GetOfficesDto,
  SetHeadOfficeDto,
  UpdateOfficeDto,
} from './dto';
import { OfficeService } from './services/office.service';

@Controller('offices')
export class OfficeController {
  constructor(private readonly officeService: OfficeService) {}

  @Post()
  @Authorize(Resources.Office, 'create')
  async createOffice(
    @Body() dto: CreateOfficeDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.officeService.create(dto, user);
  }

  @Get()
  @Authorize(Resources.Office, 'view')
  async getAllOffices(
    @Query() query: GetOfficesDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.officeService.findAll(query, user);
  }

  @Get(':id')
  @Authorize(Resources.Office, 'view')
  async getOfficeById(
    @Param('id', ParseIntPipe) officeId: number,
    @GetUser() user: PortalReqUser,
  ) {
    return this.officeService.findOne(officeId, user);
  }

  @Patch(':id')
  @Authorize(Resources.Office, 'edit')
  async updateOffice(
    @Param('id', ParseIntPipe) officeId: number,
    @Body() dto: UpdateOfficeDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.officeService.update(officeId, dto, user);
  }

  @Post('set-head-office')
  @Authorize(Resources.Office, 'edit')
  async setHeadOffice(
    @Body() dto: SetHeadOfficeDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.officeService.changeHeadOffice(dto, user);
  }

  @Post(':id/delete')
  @Authorize(Resources.Office, 'deactivate')
  async deleteOffice(
    @Param('id', ParseIntPipe) officeId: number,
    @GetUser() user: PortalReqUser,
  ) {
    return this.officeService.softDelete(officeId, user);
  }
}
