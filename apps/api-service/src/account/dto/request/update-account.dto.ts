import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

import { IsValidReference } from '@libs/common';

export class UpdateAccountDto {
  @ApiPropertyOptional({
    description: 'Custom account display name',
    example: 'Jane Doe Savings',
    minLength: 2,
    maxLength: 160,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  accountName?: string;

  @ApiPropertyOptional({
    description: 'External reference identifier',
    example: 'REF-2026-00123',
    maxLength: 120,
  })
  @IsOptional()
  @IsString()
  @IsValidReference()
  @MinLength(1)
  @MaxLength(120)
  reference?: string | null;
}
