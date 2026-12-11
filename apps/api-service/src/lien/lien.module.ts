import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';
import { CalculatorModule } from '@libs/common';
import { GAccountModule, GLienModule, GOfficeModule } from '@libs/modules';
//libs...
import { BackgroundProcessModule } from '@libs/background-process';

import { LienController } from './lien.controller';
import { LienService } from './lien.service';

@Module({
  imports: [
    DatabaseModule,
    CalculatorModule,
    BackgroundProcessModule,
    GAccountModule,
    GOfficeModule,
    GLienModule,
    CalculatorModule,
  ],
  controllers: [LienController],
  providers: [LienService],
})
export class LienModule {}
