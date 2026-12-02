import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import { Resources } from '@libs/database';
import { ParseUUID, type PortalReqUser } from '@libs/common';
import { ChangeCustomerTierDto } from '@libs/common/dto';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { CreateKycTierDto, GetKycTiersDto, UpdateKycTierDto } from './dto';
import { KycService } from './kyc.service';

@Controller('kyc')
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Post('tiers')
  @Authorize(Resources.Kyc, 'create')
  async createTier(
    @Body() dto: CreateKycTierDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.kycService.createTier(dto, user);
  }

  @Get('tiers')
  @Authorize(Resources.Kyc, 'view')
  async listTiers(
    @Query() query: GetKycTiersDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.kycService.listTiers(query, user);
  }

  @Get('tiers/:tierId')
  @Authorize(Resources.Kyc, 'view')
  async getTierById(
    @Param('tierId', ParseUUID) tierId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.kycService.getTierById(tierId, user);
  }

  @Patch('tiers/:tierId')
  @Authorize(Resources.Kyc, 'edit')
  async updateTier(
    @Param('tierId', ParseUUID) tierId: string,
    @Body() dto: UpdateKycTierDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.kycService.updateTier({ tierId, dto, user });
  }

  @Delete('tiers/:tierId')
  @Authorize(Resources.Kyc, 'deactivate')
  async deleteTier(
    @Param('tierId', ParseUUID) tierId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.kycService.deleteTier(tierId, user);
  }

  @Post('customers/:customerId/upgrade')
  @Authorize(Resources.Kyc, 'edit')
  async upgradeCustomerTier(
    @Param('customerId', ParseUUID) customerId: string,
    @Body() dto: ChangeCustomerTierDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.kycService.upgradeCustomerTier({ customerId, dto, user });
  }

  @Post('customers/:customerId/downgrade')
  @Authorize(Resources.Kyc, 'edit')
  async downgradeCustomerTier(
    @Param('customerId', ParseUUID) customerId: string,
    @Body() dto: ChangeCustomerTierDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.kycService.downgradeCustomerTier({ customerId, dto, user });
  }
}
