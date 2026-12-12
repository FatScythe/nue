import { Module } from '@nestjs/common';

import { GMiscModule } from '../misc/misc.module';
import { GOfficeModule } from '../office/office.module';
import { GCustomerService } from './customer.service';

@Module({
  imports: [GOfficeModule, GMiscModule],
  providers: [GCustomerService],
  exports: [GCustomerService],
})
export class GCustomerModule {}
