import { Module } from '@nestjs/common';

// libs...
import { GLoanModule } from '@libs/modules';

import { AccountModule } from '../account/account.module';
import { AccountingModule } from '../accounting/accounting.module';
import { LoanController } from './loan.controller';
import { LoanService } from './loan.service';

@Module({
  imports: [AccountModule, AccountingModule, GLoanModule],
  controllers: [LoanController],
  providers: [LoanService],
})
export class LoanModule {}
