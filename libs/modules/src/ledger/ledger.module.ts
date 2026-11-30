import { Module } from '@nestjs/common';

import { CalculatorModule } from '@libs/common';

import { GAccountModule } from '../account/account.module';
import { GKycModule } from '../kyc/kyc.module';
import { GLedgerService } from './ledger.service';

@Module({
  imports: [CalculatorModule, GAccountModule, GKycModule],
  providers: [GLedgerService],
  exports: [GLedgerService],
})
export class GLedgerModule {}
