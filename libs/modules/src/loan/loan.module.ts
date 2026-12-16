import { Module } from '@nestjs/common';

import { CalculatorModule } from '@libs/common';

import { GAccountModule } from '../account/account.module';
import { GLoanService } from './loan.service';

@Module({
  imports: [CalculatorModule, GAccountModule],
  providers: [GLoanService],
  exports: [GLoanService],
})
export class GLoanModule {}
