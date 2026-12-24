import { Module } from '@nestjs/common';

import { CalculatorModule } from '@libs/common';
import { GLienModule, GOfficeModule } from '@libs/modules';
import { BackgroundProcessModule } from '@libs/background-process';

import { LienController } from './lien.controller';
import { LienService } from './lien.service';

@Module({
  imports: [
    GLienModule,
    GOfficeModule,
    BackgroundProcessModule,
    CalculatorModule,
  ],
  controllers: [LienController],
  providers: [LienService],
})
export class LienModule {}
