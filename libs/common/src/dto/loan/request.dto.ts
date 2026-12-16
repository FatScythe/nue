import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';

import {
  ChargeCalculationType,
  ChargeTime,
  DEFAULT_MALE_ACCOUNT_ID,
  InterestRateType,
  LoanRepaymentFrequency,
  MoratoriumType,
  RepaymentProcessingStrategy,
} from '@libs/database';
import { IsNumericString, IsValidDate, IsValidReference } from '@libs/common';

import { ICalculateLoanRepayment } from '@app/api-service/src/common/types';

export class ApproveLoanDto {
  @ApiPropertyOptional({
    description: 'Approval notes or commentary from officer',
    example: 'Verified collateral documents and credit score.',
  })
  @IsOptional()
  @IsString()
  note?: string;
}

export class CalculateLoanRepaymentDto implements ICalculateLoanRepayment {
  // @ApiPropertyOptional()
  // @IsString()
  // @IsOptional()
  // productId?: string;

  @ApiProperty({ description: 'Principal loan amount', example: '500000.00' })
  @IsNumericString({
    min: 0,
    maxDecimalPlaces: 2,
  })
  @IsNotEmpty()
  principalAmount: string;

  @ApiProperty({
    description:
      'Annual interest rate percentage (0 to 100, e.g., 12.5 for 12.5%)',
    example: 12.5,
    minimum: 0,
    maximum: 100,
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  interestRate: number;

  @ApiProperty({
    enum: InterestRateType,
    example: InterestRateType.DecliningBalance,
  })
  @IsEnum(InterestRateType)
  interestRateType: InterestRateType;

  @ApiProperty({
    description: 'Loan tenor in terms of the repayment frequency units',
    example: 12,
  })
  @IsPositive()
  @IsInt()
  @Max(100)
  tenor: number;

  @ApiProperty({
    enum: LoanRepaymentFrequency,
    example: LoanRepaymentFrequency.Monthly,
  })
  @IsEnum(LoanRepaymentFrequency)
  repaymentFrequency: LoanRepaymentFrequency;

  @ApiPropertyOptional({
    description: 'Date when repayments begin (YYYY-MM-DD)',
    example: '2026-10-01',
  })
  @IsOptional()
  @IsString()
  repaymentStartDate?: string;

  @ApiPropertyOptional({ enum: MoratoriumType })
  @IsOptional()
  @IsEnum(MoratoriumType)
  moratoriumType?: MoratoriumType;

  @ApiPropertyOptional({
    description: 'Grace period length matching the frequency unit',
    example: 0,
  })
  @IsOptional()
  @IsPositive()
  @IsInt()
  @Min(0)
  moratoriumPeriod?: number;

  @ApiPropertyOptional({
    description:
      'Processing or loan charge value (fixed amount or percentage rate)',
    example: '5000.0',
    minimum: 0,
  })
  @IsNumericString({ min: 0, maxDecimalPlaces: 2 })
  @IsOptional()
  chargeValue?: string;

  @ApiPropertyOptional({
    description: 'Calculation method for loan charges',
    enum: ChargeCalculationType,
    example: ChargeCalculationType.Fixed,
  })
  @IsEnum(ChargeCalculationType)
  @IsOptional()
  chargeCalculationType?: ChargeCalculationType;

  @ApiPropertyOptional({
    description: 'Timing of charge collection',
    enum: ChargeTime,
    example: ChargeTime.Upfront,
  })
  @IsEnum(ChargeTime)
  @IsOptional()
  chargeTime?: ChargeTime;
}

export class DeclineLoanDto {
  @ApiProperty({
    description: 'Reason for declining the loan application',
    example: 'Debt-to-income ratio exceeds permissible threshold.',
  })
  @IsString()
  reason: string;
}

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

export class UpdateLoanDetailsDto {
  @ApiPropertyOptional({
    description: 'Custom account name',
    example: 'John Doe Loan - Refinanced',
  })
  @IsString()
  @IsOptional()
  accountName?: string;

  @ApiPropertyOptional({
    description: 'Principal amount in major currency (e.g. 50000.00)',
    example: '50000.00',
  })
  @IsNumericString({ min: 0, maxDecimalPlaces: 2 })
  @IsOptional()
  principalAmount?: string;

  @ApiPropertyOptional({
    description: 'Loan tenor in months or periods',
    example: 12,
  })
  @IsInt()
  @Min(1)
  @IsOptional()
  tenor?: number;

  @ApiPropertyOptional({
    enum: LoanRepaymentFrequency,
    example: LoanRepaymentFrequency.Monthly,
  })
  @IsEnum(LoanRepaymentFrequency)
  @IsOptional()
  repaymentFrequency?: LoanRepaymentFrequency;

  @ApiPropertyOptional({
    description: 'Annual interest rate percentage (0 to 100)',
    example: 12.5,
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100)
  @IsOptional()
  interestRate?: number;

  @ApiPropertyOptional({
    enum: InterestRateType,
    example: InterestRateType.DecliningBalance,
  })
  @IsEnum(InterestRateType)
  @IsOptional()
  interestRateType?: InterestRateType;

  @ApiPropertyOptional({
    description: 'Processing or loan charge value',
    example: '500.00',
  })
  @IsNumericString({ min: 0, maxDecimalPlaces: 2 })
  @IsOptional()
  chargeValue?: string;

  @ApiPropertyOptional({
    enum: ChargeCalculationType,
    example: ChargeCalculationType.Fixed,
  })
  @IsEnum(ChargeCalculationType)
  @IsOptional()
  chargeCalculationType?: ChargeCalculationType;

  @ApiPropertyOptional({
    enum: ChargeTime,
    example: ChargeTime.Upfront,
  })
  @IsEnum(ChargeTime)
  @IsOptional()
  chargeTime?: ChargeTime;

  @ApiPropertyOptional({ enum: MoratoriumType, example: MoratoriumType.None })
  @IsEnum(MoratoriumType)
  @IsOptional()
  moratoriumType?: MoratoriumType;

  @ApiPropertyOptional({ description: 'Moratorium duration', example: 0 })
  @IsInt()
  @Min(0)
  @Max(100)
  @IsOptional()
  moratoriumPeriod?: number;

  @ApiPropertyOptional({
    description:
      'Order of waterfall allocation for loan repayments. Defines how incoming funds are prioritized across Principal (P), Charges/Fees (C), and Interest (I). Options include: PCI (Principal -> Charge -> Interest), CPI (Charge -> Principal -> Interest), CIP (Charge -> Interest -> Principal), ICP (Interest -> Charge -> Principal), IPC (Interest -> Principal -> Charge), and PIC (Principal -> Interest -> Charge).',
    enum: RepaymentProcessingStrategy,
    default: RepaymentProcessingStrategy.PCI,
  })
  @IsEnum(RepaymentProcessingStrategy)
  @IsOptional()
  repaymentProcessingStrategy?: RepaymentProcessingStrategy =
    RepaymentProcessingStrategy.PCI;

  @ApiPropertyOptional({
    description: 'Savings/Deposit Account ID to disburse loan funds into',
    example: '019ff6e3-14bd-7da7-bc81-f83e8d48a883',
  })
  @IsUUID(7)
  @IsOptional()
  disbursementAccountId?: string;

  @ApiPropertyOptional({
    description: 'Savings/Deposit Account ID to auto-debit for loan repayments',
    example: '019ff6e3-14bd-7da7-bc81-f83e8d48a883',
  })
  @IsUUID(7)
  @IsOptional()
  repaymentAccountId?: string;

  @ApiPropertyOptional({
    example: '9041',
    description: 'Loan account control GL code',
  })
  @IsValidReference()
  @Length(1, 10)
  @IsOptional()
  loanGlCode?: string;

  @ApiPropertyOptional({
    example: '9071',
    description: 'Loan account income GL code',
  })
  @IsValidReference()
  @Length(1, 10)
  @IsOptional()
  incomeGlCode?: string;

  @ApiPropertyOptional({
    example: '3310',
    description: 'Loan fees income GL account code',
  })
  @IsValidReference()
  @Length(1, 10)
  @IsOptional()
  feeGlCode?: string;
}
