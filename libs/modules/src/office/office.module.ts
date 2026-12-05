import { Module } from '@nestjs/common';

import { GOfficeService } from './office.service';

@Module({
  exports: [GOfficeService],
  providers: [GOfficeService],
})
export class GOfficeModule {}
