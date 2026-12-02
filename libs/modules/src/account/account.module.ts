import { Module } from '@nestjs/common';

import { CalculatorModule } from '@libs/common';

import { GMiscModule } from '../misc/misc.module';
import { GAccountService } from './account.service';

@Module({
  imports: [CalculatorModule, GMiscModule],
  providers: [GAccountService],
  exports: [GAccountService],
})
export class GAccountModule {}
