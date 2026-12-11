import { ApiProperty } from '@nestjs/swagger';

import { Expose } from 'class-transformer';

import { LienStatus } from '@libs/database';

export class ReleaseLienRespDto {
  @Expose()
  @ApiProperty({ example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a' })
  lienId: string;

  @Expose()
  @ApiProperty({ enum: LienStatus, example: LienStatus.Released })
  status: LienStatus;

  @Expose()
  @ApiProperty({ example: '1500.00' })
  releasedAmount: string;

  @Expose()
  @ApiProperty()
  releasedAt: Date;
}
