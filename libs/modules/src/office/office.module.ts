import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';

import { GOfficeService } from './office.service';

@Module({
  imports: [DatabaseModule],
  exports: [GOfficeService],
  providers: [GOfficeService],
})
export class GOfficeModule {}
