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

import { AccountProductStatus, Resources } from '@libs/database';
import { ParseUUID, type PortalReqUser } from '@libs/common';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { AccountProductService } from './account-product.service';
import {
  CreateLoanProductDto,
  CreateSavingsProductDto,
  GetAllProducts,
  UpdateAccountOverridesDto,
  UpdateAccountProductDto,
} from './dto';

@Controller('products')
export class AccountProductController {
  constructor(private readonly accountProductService: AccountProductService) {}

  @Post('savings')
  @Authorize(Resources.Product, 'create')
  @HttpCode(HttpStatus.CREATED)
  async createSavingsProduct(
    @Body() dto: CreateSavingsProductDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.createSavingsProduct(dto, user);
  }

  @Post('loan')
  @Authorize(Resources.Product, 'create')
  @HttpCode(HttpStatus.CREATED)
  async createLoanProduct(
    @Body() dto: CreateLoanProductDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.createLoanProduct(dto, user);
  }

  @Get()
  @Authorize(Resources.Product, 'view')
  @HttpCode(HttpStatus.OK)
  async findAllProducts(
    @Query() dto: GetAllProducts,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.findAllProducts(dto, user);
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Product, 'view')
  async findProductById(
    @Param('id', ParseUUID) id: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.findProductById(id, user);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Product, 'edit')
  async updateProduct(
    @Param('id', ParseUUID) id: string,
    @Body() dto: UpdateAccountProductDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.updateProduct({
      productId: id,
      dto,
      user,
    });
  }

  @Post(':id/delete')
  @HttpCode(HttpStatus.OK)
  @Authorize(Resources.Product, 'deactivate')
  async deleteProduct(
    @Param('id', ParseUUID) id: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.deleteProduct(id, user);
  }

  @Patch(':id/inactive')
  @Authorize(Resources.Product, 'deactivate')
  async markProductInactive(
    @Param('id', ParseUUID) id: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.updateProductStatus(
      id,
      AccountProductStatus.Inactive,
      user,
    );
  }

  @Patch(':id/deprecate')
  @Authorize(Resources.Product, 'deactivate')
  async deprecateProduct(
    @Param('id', ParseUUID) id: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.updateProductStatus(
      id,
      AccountProductStatus.Deprecated,
      user,
    );
  }

  @Patch(':accountId/overrides')
  @Authorize(Resources.Product, 'edit')
  @HttpCode(HttpStatus.OK)
  async updateLoanOverrides(
    @Param('accountId', ParseUUID) accountId: string,
    @Body() dto: UpdateAccountOverridesDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.updateLoanAccountOverrides({
      accountId,
      dto,
      user,
    });
  }

  @Patch(':accountId/overrides')
  @Authorize(Resources.Product, 'edit')
  @HttpCode(HttpStatus.OK)
  async updateSavingsOverrides(
    @Param('accountId', ParseUUID) accountId: string,
    @Body() dto: UpdateAccountOverridesDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.accountProductService.updateSavingsAccountOverrides({
      accountId,
      dto,
      user,
    });
  }
}
