import { Module } from '@nestjs/common';

import { GMiscService } from './misc.service';

@Module({
  providers: [GMiscService],
  exports: [GMiscService],
})
export class GMiscModule {}
