import { Module } from '@nestjs/common';

import { GUserService } from './user.service';

@Module({
  imports: [],
  providers: [GUserService],
  exports: [GUserService],
})
export class GUserModule {}
