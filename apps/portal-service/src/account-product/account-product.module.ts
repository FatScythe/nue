import { Module } from '@nestjs/common';

import { DatabaseModule, RedisModule } from '@libs/database';
import { CalculatorModule } from '@libs/common';
import { GUserModule } from '@libs/modules';

import { AccountProductController } from './account-product.controller';
import { AccountProductService } from './account-product.service';

@Module({
  imports: [DatabaseModule, CalculatorModule, RedisModule, GUserModule],
  controllers: [AccountProductController],
  providers: [AccountProductService],
})
export class AccountProductModule {}
