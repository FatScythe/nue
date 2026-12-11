import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Expose, Type } from 'class-transformer';

import { LienStatus } from '@libs/database';
import { PaginationMetaResponseDto } from '@libs/common/dto';

export class LienItemRespDto {
  @Expose()
  @ApiProperty({ example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a' })
  id: string;

  @Expose()
  @ApiProperty({ example: '0194f1c8-1111-7d90-9c1a-4f3e2d1c0b9a' })
  accountId: string;

  @Expose()
  @ApiProperty({ example: '1500.00' })
  amount: string;

  @Expose()
  @ApiPropertyOptional({ nullable: true, example: 'Pending dispute hold' })
  reason: string | null;

  @Expose()
  @ApiPropertyOptional({ nullable: true, example: 'LIEN-REF-001' })
  reference: string | null;

  @Expose()
  @ApiProperty({ enum: LienStatus, example: LienStatus.Active })
  status: LienStatus;

  @Expose()
  @ApiPropertyOptional({ nullable: true })
  expiresAt: Date | null;

  @Expose()
  @ApiProperty({ example: '0194f1c8-2222-7d90-9c1a-4f3e2d1c0b9a' })
  createdBy: string;

  @Expose()
  @ApiPropertyOptional({ nullable: true })
  approvedBy: string | null;

  @Expose()
  @ApiPropertyOptional({ nullable: true })
  releasedBy?: string | null;

  @Expose()
  @ApiProperty()
  createdAt: Date;

  @Expose()
  @ApiProperty()
  updatedAt: Date;
}

export class LiensListDataRespDto {
  @Expose()
  @Type(() => LienItemRespDto)
  @ApiProperty({ type: [LienItemRespDto] })
  liens: LienItemRespDto[];

  @Expose()
  @ApiProperty({ example: '2500.00' })
  accountLienAmount: string;
}

export class PaginatedLiensRespDto {
  @Expose()
  @Type(() => LiensListDataRespDto)
  @ApiProperty({ type: LiensListDataRespDto })
  data: LiensListDataRespDto;

  @Expose()
  @Type(() => PaginationMetaResponseDto)
  @ApiProperty({ type: PaginationMetaResponseDto })
  meta: PaginationMetaResponseDto;
}
