import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Expose, Type } from 'class-transformer';

import {
  Currency,
  TransactionCategory,
  TransactionStatus,
} from '@libs/database';
import { PaginationMetaResponseDto } from '@libs/common/dto';

export class TransactionItemRespDto {
  @Expose()
  @ApiProperty({ example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a' })
  id: string;

  @Expose()
  @ApiPropertyOptional({ example: 'TXN-20261209-001' })
  reference?: string | null;

  @Expose()
  @ApiPropertyOptional({ example: 'Transfer from savings' })
  narration?: string | null;

  @Expose()
  @ApiProperty({ example: '1500.00' })
  amount: string;

  @Expose()
  @ApiProperty({ example: '5.00' })
  fee: string;

  @Expose()
  @ApiPropertyOptional({ example: Currency.Ngn, enum: Currency })
  currency?: Currency;

  @Expose()
  @ApiPropertyOptional({
    enum: TransactionStatus,
    example: TransactionStatus.Successful,
  })
  status?: TransactionStatus;

  @Expose()
  @ApiPropertyOptional({
    enum: TransactionCategory,
    example: TransactionCategory.Deposit,
  })
  category: TransactionCategory | null;

  @Expose()
  @ApiPropertyOptional({ example: '0194f1c8-1111-7d90-9c1a-4f3e2d1c0b9a' })
  approvedBy?: string | null;

  @Expose()
  @ApiPropertyOptional({ example: '0194f1c8-1111-7d90-9c1a-4f3e2d1c0b9a' })
  createdBy?: string | null;

  @Expose()
  @ApiPropertyOptional({ example: '0194f1c8-1111-7d90-9c1a-4f3e2d1c0b9a' })
  senderAccountId?: string | null;

  @Expose()
  @ApiPropertyOptional({ example: '0194f1c8-2222-7d90-9c1a-4f3e2d1c0b9a' })
  receiverAccountId?: string | null;

  @Expose()
  @ApiPropertyOptional({ example: 1 })
  officeId?: number | null;

  @Expose()
  @ApiPropertyOptional()
  metadata?: Record<string, any> | null;

  @Expose()
  @ApiPropertyOptional()
  createdAt?: Date | string;

  @Expose()
  @ApiPropertyOptional()
  updatedAt?: Date | string;
}

export class PaginatedTransactionsRespDto {
  @Expose()
  @Type(() => TransactionItemRespDto)
  @ApiProperty({ type: [TransactionItemRespDto] })
  data: TransactionItemRespDto[];

  @Expose()
  @Type(() => PaginationMetaResponseDto)
  @ApiProperty({ type: PaginationMetaResponseDto })
  meta: PaginationMetaResponseDto;
}
