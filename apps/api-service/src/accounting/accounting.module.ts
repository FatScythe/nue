import { Module } from '@nestjs/common';

//libs...
import { DatabaseModule } from '@libs/database';
import { GLedgerModule } from '@libs/modules';

import { AccountingController } from './accounting.controller';
import { AccountingService } from './accounting.service';

@Module({
  imports: [DatabaseModule, GLedgerModule],
  controllers: [AccountingController],
  providers: [AccountingService],
})
export class AccountingModule {}
