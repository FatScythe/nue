import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Expose, Type } from 'class-transformer';

import { GlCategory, GlNormalBalance, GlStatus } from '@libs/database';

export class GlAccountItemRespDto {
  @Expose()
  @ApiProperty({ example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a' })
  id: string;

  @Expose()
  @ApiProperty({ example: 1 })
  tenantId: number;

  @Expose()
  @ApiProperty({ example: '1010' })
  code: string;

  @Expose()
  @ApiProperty({ example: 'Cash in Vault' })
  name: string;

  @Expose()
  @ApiProperty({ enum: GlCategory, example: GlCategory.Asset })
  category: GlCategory;

  @Expose()
  @ApiProperty({ enum: GlStatus, example: GlStatus.Active })
  status: GlStatus;

  @Expose()
  @ApiProperty({ enum: GlNormalBalance, example: GlNormalBalance.Debit })
  normalBalance: GlNormalBalance;

  @Expose()
  @ApiProperty({ example: '5000.00' })
  debit: string;

  @Expose()
  @ApiProperty({ example: '2000.00' })
  credit: string;

  @Expose()
  @ApiProperty({ example: '7000.00' })
  net: string;

  @Expose()
  @ApiPropertyOptional({
    nullable: true,
    example: '0194f1c8-1111-7d90-9c1a-4f3e2d1c0b9a',
  })
  parentId: string | null;

  @Expose()
  @ApiProperty({ example: true })
  allowDirectBooking: boolean;

  @Expose()
  @ApiProperty({ example: '0194f1c8-2222-7d90-9c1a-4f3e2d1c0b9a' })
  createdBy: string;

  @Expose()
  @ApiPropertyOptional({
    nullable: true,
    example: '0194f1c8-3333-7d90-9c1a-4f3e2d1c0b9a',
  })
  approvedBy: string | null;

  @Expose()
  @ApiProperty()
  createdAt: Date;

  @Expose()
  @ApiProperty()
  updatedAt: Date;
}

export class PaginatedGlAccountsRespDto {
  @Expose()
  @Type(() => GlAccountItemRespDto)
  @ApiProperty({ type: [GlAccountItemRespDto] })
  data: GlAccountItemRespDto[];

  @Expose()
  @ApiProperty()
  meta: Record<string, unknown>;
}
