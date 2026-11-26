import { IsEnum, IsInt, IsOptional, Min } from 'class-validator';

import {
  ChargeCalculationType,
  ChargeTime,
  InterestRateType,
  LoanRepaymentFrequency,
  MoratoriumType,
  RepaymentProcessingStrategy,
} from '@libs/database';
import { IsNumericString } from '@libs/common';

import { BaseAccountProductDto } from './base.dto';

export class CreateSavingsProductDto extends BaseAccountProductDto {}

export class CreateLoanProductDto extends BaseAccountProductDto {
  @IsOptional()
  @IsEnum(ChargeCalculationType)
  chargeCalculationType?: ChargeCalculationType;

  @IsOptional()
  @IsEnum(ChargeTime)
  chargeTime?: ChargeTime;

  @IsOptional()
  @IsNumericString()
  chargeValue?: string | null;

  @IsOptional()
  @IsEnum(LoanRepaymentFrequency)
  repaymentFrequency?: LoanRepaymentFrequency | null;

  @IsOptional()
  @IsEnum(RepaymentProcessingStrategy)
  repaymentProcessingStrategy?: RepaymentProcessingStrategy | null;

  @IsOptional()
  @IsEnum(InterestRateType)
  interestRateType?: InterestRateType | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  moratoriumPeriod?: number | null;

  @IsOptional()
  @IsEnum(MoratoriumType)
  moratoriumType?: MoratoriumType | null;
}
