import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';

import { GUserService } from './user.service';

@Module({
  imports: [DatabaseModule],
  providers: [GUserService],
  exports: [GUserService],
})
export class GUserModule {}
