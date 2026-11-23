import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import moment from 'moment';

import {
  DEFAULT_ACC_PRODUCT_SAVINGS_ID,
  DEFAULT_FEMALE_CUSTOMER_ID,
} from '@libs/database';
import {
  DATE_FORMAT,
  IsNumericString,
  IsValidDate,
  IsValidReference,
} from '@libs/common';

export class CreateSavingsAccountDto {
  @ApiPropertyOptional({
    description:
      'Flag indicating whether to immediately activate the savings account',
    default: false,
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  activate: boolean = false;

  @ApiPropertyOptional({
    description: 'Product Id for savings account to be created',
    example: DEFAULT_ACC_PRODUCT_SAVINGS_ID,
  })
  @IsNotEmpty()
  @IsString()
  @IsUUID('7')
  productId: string;

  @ApiPropertyOptional({
    description: 'External reference identifier',
    example: 'REF-2026-00123',
  })
  @IsOptional()
  @IsValidReference()
  @IsString()
  reference?: string;

  @ApiProperty({
    description: 'Unique identifier (UUID) of the customer',
    example: DEFAULT_FEMALE_CUSTOMER_ID,
  })
  @IsString()
  @IsNotEmpty()
  @IsUUID()
  customerId: string;

  @ApiPropertyOptional({
    description: 'Custom account display name',
    example: 'John Doe Savings',
  })
  @IsOptional()
  @IsString()
  accountName?: string;

  @ApiPropertyOptional({
    description: 'Creation date in YYYY-MM-DD format',
    example: moment().format(DATE_FORMAT),
  })
  @IsValidDate()
  @IsOptional()
  createdDate?: string;

  @ApiPropertyOptional({
    description: 'Initial deposit amount on account opening',
    example: '0.0',
  })
  @IsOptional()
  @IsNumericString({
    min: 0,
    maxDecimalPlaces: 2,
  })
  openingBalance?: string;

  @ApiPropertyOptional({
    description:
      'Cash/Vault GL code used to fund the opening balance (defaults to Main Cash Vault if omitted)',
    example: '1000-01',
  })
  @IsOptional()
  @IsString()
  cashGlCode?: string;

  @ApiPropertyOptional({
    description: 'Target amount for target savings in major units',
    example: null,
  })
  @IsNumber()
  @Min(0)
  @IsOptional()
  targetAmount?: number;

  @ApiPropertyOptional({
    description: 'Target date (YYYY-MM-DD)',
    example: null,
  })
  @IsString()
  @IsOptional()
  targetDate?: string;

  @ApiPropertyOptional({
    description: 'Lock period end timestamp/date',
    example: null,
  })
  @IsString()
  @IsOptional()
  lockPeriodEnd?: string;
}
