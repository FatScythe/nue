import { Module } from '@nestjs/common';

//libs...
import { RedisModule } from '@libs/database';
import { GLedgerModule } from '@libs/modules';
import { IdempotencyModule } from '@libs/idempotency';

import { AccountingController } from './accounting.controller';
import { AccountingService } from './accounting.service';

@Module({
  imports: [GLedgerModule, RedisModule, IdempotencyModule],
  controllers: [AccountingController],
  providers: [AccountingService],
  exports: [AccountingService],
})
export class AccountingModule {}
