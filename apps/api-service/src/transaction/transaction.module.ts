import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';
//libs...
import { CalculatorModule } from '@libs/common';
import { GAccountModule, GLedgerModule, GOfficeModule } from '@libs/modules';

import { AccountingModule } from '../accounting/accounting.module';
import { TransactionController } from './transaction.controller';
import { TransactionService } from './transaction.service';

@Module({
  imports: [
    DatabaseModule,
    CalculatorModule,
    GLedgerModule,
    GAccountModule,
    AccountingModule,
    GOfficeModule,
  ],
  controllers: [TransactionController],
  providers: [TransactionService],
  exports: [TransactionService],
})
export class TransactionModule {}
