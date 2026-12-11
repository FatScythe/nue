import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Expose, Type } from 'class-transformer';

import { JournalEntryStatus } from '@libs/database';
import { PaginationMetaResponseDto } from '@libs/common/dto';

export class GlEntryLineItemRespDto {
  @Expose()
  @ApiProperty({ example: '0194f1c8-4444-7d90-9c1a-4f3e2d1c0b9a' })
  id: string;

  @Expose()
  @ApiProperty({ example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a' })
  glAccountId: string;

  @Expose()
  @ApiProperty({ example: '1000.00' })
  debit: string;

  @Expose()
  @ApiProperty({ example: '0.00' })
  credit: string;

  @Expose()
  @ApiPropertyOptional({ nullable: true, example: 'Vault cash debit leg' })
  description: string | null;
}

export class GlTransactionItemRespDto {
  @Expose()
  @ApiProperty({ example: '0194f1c8-5555-7d90-9c1a-4f3e2d1c0b9a' })
  lineId: string;

  @Expose()
  @ApiProperty({ example: '0194f1c8-6666-7d90-9c1a-4f3e2d1c0b9a' })
  journalEntryId: string;

  @Expose()
  @ApiProperty({ example: 'JRN-20261211-001' })
  reference: string;

  @Expose()
  @ApiProperty()
  entryDate: Date;

  @Expose()
  @ApiProperty({ example: 'Customer cash deposit settlement' })
  entryDescription: string;

  @Expose()
  @ApiPropertyOptional({ nullable: true, example: 'Teller 01 deposit' })
  lineDescription: string | null;

  @Expose()
  @ApiProperty({ enum: JournalEntryStatus, example: JournalEntryStatus.Posted })
  status: JournalEntryStatus;

  @Expose()
  @ApiProperty({ example: '1000.00' })
  debit: string;

  @Expose()
  @ApiProperty({ example: '0.00' })
  credit: string;

  @Expose()
  @ApiProperty()
  createdAt: Date;

  @Expose()
  @ApiPropertyOptional({ type: [GlEntryLineItemRespDto] })
  @Type(() => GlEntryLineItemRespDto)
  entryLines?: GlEntryLineItemRespDto[];
}

export class PaginatedGlTransactionsRespDto {
  @Expose()
  @Type(() => GlTransactionItemRespDto)
  @ApiProperty({ type: [GlTransactionItemRespDto] })
  data: GlTransactionItemRespDto[];

  @Expose()
  @Type(() => PaginationMetaResponseDto)
  @ApiProperty({ type: PaginationMetaResponseDto })
  meta: PaginationMetaResponseDto;
}
