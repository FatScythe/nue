import { Module } from '@nestjs/common';

//libs...
import { DatabaseModule, RedisModule } from '@libs/database';
import { GLedgerModule } from '@libs/modules';
import { IdempotencyModule } from '@libs/idempotency';

import { AccountingController } from './accounting.controller';
import { AccountingService } from './accounting.service';

@Module({
  imports: [DatabaseModule, GLedgerModule, RedisModule, IdempotencyModule],
  controllers: [AccountingController],
  providers: [AccountingService],
  exports: [AccountingService],
})
export class AccountingModule {}
