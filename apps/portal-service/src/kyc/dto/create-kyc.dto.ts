import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

import { CustomerTier, CustomerType } from '@libs/database/drizzle/enums';
import { type KycStepInputType } from '@libs/database/drizzle/schemas';
import { IsNumericString } from '@libs/common';

export class KycStepDto {
  @IsString()
  code: string;

  @IsString()
  label: string;

  @IsBoolean()
  required: boolean;

  @IsInt()
  @Min(1)
  order: number;

  @IsOptional()
  @IsEnum(['string', 'date', 'object', 'url'])
  inputType: KycStepInputType;
}

export class CreateKycTierDto {
  @IsEnum(CustomerTier)
  tier: CustomerTier;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsEnum(CustomerType)
  customerType: CustomerType;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => KycStepDto)
  steps?: KycStepDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requiredDocuments?: string[];

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  singleTransactionLimit?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  dailyTransactionLimit?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  monthlyTransactionLimit?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  maxBalanceLimit?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean = true;
}
