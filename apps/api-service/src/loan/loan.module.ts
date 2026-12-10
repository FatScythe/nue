import { Module } from '@nestjs/common';

// libs...
import { CalculatorModule } from '@libs/common';
import { GAccountModule } from '@libs/modules';

import { AccountModule } from '../account/account.module';
import { AccountingModule } from '../accounting/accounting.module';
import { LoanController } from './loan.controller';
import { LoanService } from './loan.service';

@Module({
  imports: [AccountModule, CalculatorModule, AccountingModule, GAccountModule],
  controllers: [LoanController],
  providers: [LoanService],
})
export class LoanModule {}
