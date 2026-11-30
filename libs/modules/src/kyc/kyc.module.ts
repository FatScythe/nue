import { Module } from '@nestjs/common';

import { GKycService } from './kyc.service';

@Module({
  imports: [],
  providers: [GKycService],
  exports: [GKycService],
})
export class GKycModule {}
