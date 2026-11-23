import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';
//libs...
import { CalculatorModule } from '@libs/common';
import { GAccountModule } from '@libs/modules';

import { AccountModule } from '../account/account.module';
import { CustomerController } from './customer.controller';
import { CustomerService } from './customer.service';

@Module({
  imports: [DatabaseModule, AccountModule, CalculatorModule, GAccountModule],
  controllers: [CustomerController],
  providers: [CustomerService],
})
export class CustomerModule {}
