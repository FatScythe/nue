import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';
import { CalculatorModule } from '@libs/common';

import { GAccountModule } from '../account/account.module';
import { GLedgerService } from './ledger.service';

@Module({
  imports: [CalculatorModule, DatabaseModule, GAccountModule],
  providers: [GLedgerService],
  exports: [GLedgerService],
})
export class GLedgerModule {}
