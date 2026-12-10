import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';
import { CalculatorModule } from '@libs/common';
import { GAccountModule, GOfficeModule } from '@libs/modules';

import { AccountingModule } from '../accounting/accounting.module';
import { TransactionController } from './transaction.controller';
import { TransactionService } from './transaction.service';

@Module({
  imports: [
    DatabaseModule,
    CalculatorModule,
    GAccountModule,
    GOfficeModule,
    AccountingModule,
  ],
  controllers: [TransactionController],
  providers: [TransactionService],
  exports: [TransactionService],
})
export class TransactionModule {}
