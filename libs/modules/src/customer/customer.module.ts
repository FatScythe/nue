import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';

import { GMiscModule } from '../misc/misc.module';
import { GOfficeModule } from '../office/office.module';
import { GCustomerService } from './customer.service';

@Module({
  imports: [DatabaseModule, GOfficeModule, GMiscModule],
  providers: [GCustomerService],
  exports: [GCustomerService],
})
export class GCustomerModule {}
