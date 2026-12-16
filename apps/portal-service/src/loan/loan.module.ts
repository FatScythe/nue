import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';
import { GLoanModule } from '@libs/modules';

import { AccountModule } from '../account/account.module';
import { AccountingModule } from '../accounting/accounting.module';
import { LoanController } from './loan.controller';
import { LoanService } from './loan.service';

@Module({
  imports: [DatabaseModule, AccountModule, AccountingModule, GLoanModule],
  controllers: [LoanController],
  providers: [LoanService],
})
export class LoanModule {}
