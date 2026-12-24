import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';

import { GRoleService } from './role.service';

@Module({
  imports: [DatabaseModule],
  providers: [GRoleService],
  exports: [GRoleService],
})
export class GRoleModule {}
