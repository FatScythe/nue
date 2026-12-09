import { Module } from '@nestjs/common';

import { DatabaseModule, RedisModule } from '@libs/database';
//libs...
import { CalculatorModule } from '@libs/common';
import { GAccountModule, GLedgerModule, GOfficeModule } from '@libs/modules';

import { TransactionController } from './transaction.controller';
import { TransactionService } from './transaction.service';

@Module({
  imports: [
    DatabaseModule,
    CalculatorModule,
    GLedgerModule,
    GAccountModule,
    GOfficeModule,
    RedisModule,
  ],
  controllers: [TransactionController],
  providers: [TransactionService],
  exports: [TransactionService],
})
export class TransactionModule {}
