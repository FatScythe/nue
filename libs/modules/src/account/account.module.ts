import { Module } from '@nestjs/common';

import { CalculatorModule } from '@libs/common';

import { GMiscModule } from '../misc/misc.module';
import { GOfficeModule } from '../office/office.module';
import { GAccountService } from './account.service';

@Module({
  imports: [CalculatorModule, GMiscModule, GOfficeModule],
  providers: [GAccountService],
  exports: [GAccountService],
})
export class GAccountModule {}
