import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  Min,
} from 'class-validator';

import {
  AccountProductStatus,
  AccountTenorUnit,
  Currency,
  ShariaContractType,
} from '@libs/database';
import { IsNumericString, IsValidReference } from '@libs/common';

export class BaseAccountProductDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  code: string;

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  description?: string;

  @IsOptional()
  @IsEnum(AccountProductStatus)
  status?: AccountProductStatus;

  // Defaults to ['*'] in DB if omitted; pass ['*'] or explicit field names...
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  overridableFields?: string[];

  @IsOptional()
  @IsBoolean()
  isShariaCompliant?: boolean;

  @IsOptional()
  @IsEnum(ShariaContractType)
  shariaContractType?: ShariaContractType | null;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(Currency, { each: true })
  supportedCurrencies?: Currency[];

  // Minor-unit bigint values sent as numeric strings to preserve precision...
  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  minBalance?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  minInitialDeposit?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  minAmount?: string | null;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  maxAmount?: string | null;

  // Decimal/numeric rates sent as numeric strings...
  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 4, min: 0 })
  defaultRate?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  customerProfitShareRatio?: string | null;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  bankProfitShareRatio?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  minTenor?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxTenor?: number | null;

  @IsOptional()
  @IsEnum(AccountTenorUnit)
  tenorUnit?: AccountTenorUnit | null;

  @IsOptional()
  @IsBoolean()
  allowOverdraft?: boolean;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  overdraftLimit?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 4, min: 0 })
  overdraftRate?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  adminFee?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 2, min: 0 })
  lateFeeAmount?: string;

  @IsOptional()
  @IsNumericString({ isPositive: true, maxDecimalPlaces: 4, min: 0 })
  earlyLiquidationPenaltyRate?: string;

  // GL mappings accepted as GL codes and resolved to GeneralLedgers.id by tenantId...
  @IsOptional()
  @IsString()
  @Length(1, 10)
  @IsValidReference()
  controlGlCode?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 10)
  @IsValidReference()
  incomeGlCode?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 10)
  @IsValidReference()
  expenseGlCode?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 10)
  @IsValidReference()
  feeIncomeGlCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  @IsValidReference()
  charityGlCode?: string | null;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
