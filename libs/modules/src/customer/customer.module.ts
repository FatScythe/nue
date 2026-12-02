import { Module } from '@nestjs/common';

import { GMiscModule } from '../misc/misc.module';
import { GCustomerService } from './customer.service';

@Module({
  imports: [GMiscModule],
  providers: [GCustomerService],
  exports: [GCustomerService],
})
export class GCustomerModule {}
