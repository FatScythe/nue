import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';
import { GAccountModule, GCustomerModule } from '@libs/modules';

import { TransactionModule } from '../transaction/transaction.module';
import { CustomerController } from './customer.controller';
import { CustomerService } from './customer.service';

@Module({
  imports: [DatabaseModule, GAccountModule, GCustomerModule, TransactionModule],
  controllers: [CustomerController],
  providers: [CustomerService],
})
export class CustomerModule {}
