import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';

import { GKycService } from './kyc.service';

@Module({
  imports: [DatabaseModule],
  providers: [GKycService],
  exports: [GKycService],
})
export class GKycModule {}
