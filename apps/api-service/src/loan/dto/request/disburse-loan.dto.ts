import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsOptional, IsString, IsUUID } from 'class-validator';

import { DEFAULT_MALE_ACCOUNT_ID } from '@libs/database';
import { IsValidDate } from '@libs/common';

export class DisburseLoanDto {
  @ApiPropertyOptional({
    description: 'Target account ID where funds will be deposited',
    example: DEFAULT_MALE_ACCOUNT_ID,
  })
  @IsUUID('7')
  @IsOptional()
  @IsString()
  disbursementAccountId?: string;

  @ApiPropertyOptional({
    description: 'Target account ID where loans will be repaid from',
    example: DEFAULT_MALE_ACCOUNT_ID,
  })
  @IsUUID('7')
  @IsOptional()
  @IsString()
  repaymentAccountId?: string;

  @ApiPropertyOptional({
    description: 'Disbursement timestamp override (YYYY-MM-DD)',
    example: '2026-09-15',
  })
  @IsValidDate()
  @IsOptional()
  @IsString()
  disbursementDate?: string;
}
