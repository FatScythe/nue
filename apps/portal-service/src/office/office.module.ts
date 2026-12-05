import { Module } from '@nestjs/common';

import { DatabaseModule, RedisModule } from '@libs/database';
import { GOfficeModule } from '@libs/modules';

import { OfficeController } from './office.controller';
import { OfficeService } from './services/office.service';
import { UserOfficeService } from './services/user-office.service';

@Module({
  imports: [DatabaseModule, RedisModule, GOfficeModule],
  controllers: [OfficeController],
  providers: [OfficeService, UserOfficeService],
  exports: [UserOfficeService],
})
export class OfficeModule {}
