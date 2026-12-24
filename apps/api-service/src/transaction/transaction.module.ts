import { Module } from '@nestjs/common';

//libs...
import { CalculatorModule } from '@libs/common';
import { GAccountModule, GLedgerModule, GOfficeModule } from '@libs/modules';

import { AccountingModule } from '../accounting/accounting.module';
import { TransactionController } from './transaction.controller';
import { TransactionService } from './transaction.service';

@Module({
  imports: [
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
