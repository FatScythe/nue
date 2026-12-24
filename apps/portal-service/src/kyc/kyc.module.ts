import { Module } from '@nestjs/common';

import { RedisModule } from '@libs/database';
import { CalculatorModule } from '@libs/common';
import { GCustomerModule, GKycModule, GUserModule } from '@libs/modules';

import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';

@Module({
  imports: [
    CalculatorModule,
    GUserModule,
    GKycModule,
    GCustomerModule,
    RedisModule,
  ],
  controllers: [KycController],
  providers: [KycService],
})
export class KycModule {}
