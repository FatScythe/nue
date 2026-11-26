import { Module } from '@nestjs/common';

import { GRoleService } from './role.service';

@Module({
  imports: [],
  providers: [GRoleService],
  exports: [GRoleService],
})
export class GRoleModule {}
