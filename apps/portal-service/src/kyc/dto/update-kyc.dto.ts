import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

import { IsNumericString } from '@libs/common';

import { KycStepDto } from './create-kyc.dto';

export class UpdateKycTierDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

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
  isActive?: boolean;
}
