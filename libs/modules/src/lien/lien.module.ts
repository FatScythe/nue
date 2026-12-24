import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';
import { CalculatorModule } from '@libs/common';

import { GAccountModule } from '../account/account.module';
import { GLienService } from './lien.service';

@Module({
  imports: [DatabaseModule, CalculatorModule, GAccountModule],
  providers: [GLienService],
  exports: [GLienService],
})
export class GLienModule {}
