import { Module } from '@nestjs/common';

import { DatabaseModule, RedisModule } from '@libs/database';
import { GRoleModule, GUserModule } from '@libs/modules';

import { RoleController } from './role.controller';
import { RoleService } from './role.service';

@Module({
  imports: [DatabaseModule, GRoleModule, RedisModule, GUserModule],
  controllers: [RoleController],
  providers: [RoleService],
})
export class RoleModule {}
