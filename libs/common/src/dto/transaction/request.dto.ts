import { ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import { IsNumberString, IsOptional, IsString, Length } from 'class-validator';

import { PaginationParamDto } from '../request.dto';

export class GetAccountTransactionDto extends PaginationParamDto {
  @ApiPropertyOptional({
    description:
      'Filter transactions by narration or description text (partial match)',
    example: 'Transfer from savings',
  })
  @IsOptional()
  @IsString()
  narration?: string;

  @ApiPropertyOptional({
    description:
      'Filter transactions by exact or partial transaction reference',
    example: 'TXN-20261208-001',
  })
  @IsOptional()
  @IsString()
  reference?: string;
}

export class GetTransactionDto extends PaginationParamDto {
  @ApiPropertyOptional({
    description:
      'Filter transactions where the account is sender or receiver (UUID v7)',
    example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a',
  })
  @IsOptional()
  accountId?: string;

  @ApiPropertyOptional({
    description:
      'Filter transactions where the account number is sender or receiver',
    example: 'XXXXXXXX02',
  })
  @IsOptional()
  accountNumber?: string;

  @ApiPropertyOptional({
    description: 'Filter transactions by branch/office ID',
    example: 1,
  })
  @IsOptional()
  @IsNumberString()
  @Type(() => Number)
  officeId?: number;

  @ApiPropertyOptional({
    description:
      'Filter transactions by narration or description text (partial match)',
    example: 'Transfer from savings',
  })
  @IsOptional()
  @IsString()
  @Length(1, 30)
  narration?: string;

  @ApiPropertyOptional({
    description:
      'Filter transactions by exact or partial transaction reference',
    example: 'TXN-20261208-001',
  })
  @IsOptional()
  @IsString()
  @Length(2, 30)
  reference?: string;
}
