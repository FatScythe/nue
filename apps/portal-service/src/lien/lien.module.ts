import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';
import { CalculatorModule } from '@libs/common';
import { GLienModule, GOfficeModule } from '@libs/modules';
import { BackgroundProcessModule } from '@libs/background-process';

import { LienController } from './lien.controller';
import { LienService } from './lien.service';

@Module({
  imports: [
    DatabaseModule,
    GLienModule,
    GOfficeModule,
    BackgroundProcessModule,
    CalculatorModule,
  ],
  controllers: [LienController],
  providers: [LienService],
})
export class LienModule {}
