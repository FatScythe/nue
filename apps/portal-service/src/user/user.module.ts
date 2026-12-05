import { Module } from '@nestjs/common';

import { DatabaseModule, RedisModule } from '@libs/database';
import { TokenModule } from '@libs/token';
import { GRoleModule, GUserModule } from '@libs/modules';
import { BackgroundProcessModule } from '@libs/background-process';

import { OfficeModule } from '../office/office.module';
import { UserController } from './user.controller';
import { UserService } from './user.service';

@Module({
  imports: [
    DatabaseModule,
    TokenModule,
    BackgroundProcessModule,
    GUserModule,
    RedisModule,
    GRoleModule,
    OfficeModule,
    OfficeModule,
  ],
  controllers: [UserController],
  exports: [UserService],
  providers: [UserService],
})
export class UserModule {}
