import { Module } from '@nestjs/common';

import { RedisModule } from '@libs/database';
//libs...
import { CalculatorModule } from '@libs/common';
import { GAccountModule, GCustomerModule, GKycModule } from '@libs/modules';

import { AccountingModule } from '../accounting/accounting.module';
import { CustomerController } from './customer.controller';
import { CustomerService } from './customer.service';

@Module({
  imports: [
    GCustomerModule,
    GKycModule,
    CalculatorModule,
    GAccountModule,
    AccountingModule,
    RedisModule,
  ],
  controllers: [CustomerController],
  providers: [CustomerService],
})
export class CustomerModule {}
