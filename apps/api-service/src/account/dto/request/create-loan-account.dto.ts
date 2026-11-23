import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import moment from 'moment';

import {
  ChargeCalculationType,
  ChargeTime,
  DEFAULT_ACC_PRODUCT_LOAN_ID,
  DEFAULT_BUSINESS_CUSTOMER_ID,
  InterestRateType,
  LoanRepaymentFrequency,
  MoratoriumType,
  RepaymentProcessingStrategy,
} from '@libs/database';
import { DATE_FORMAT, IsNumericString, IsValidDate } from '@libs/common';

export class CreateLoanAccountDto {
  @ApiPropertyOptional({
    description: 'Product Id for loan account to be created',
    default: null,
    example: DEFAULT_ACC_PRODUCT_LOAN_ID,
  })
  @IsNotEmpty()
  @IsString()
  @IsUUID('7')
  productId: string;

  @ApiProperty({
    description: 'Target Customer ID',
    example: DEFAULT_BUSINESS_CUSTOMER_ID,
  })
  @IsString()
  @IsNotEmpty()
  customerId: string;

  @ApiPropertyOptional({
    description: 'Custom account name. Defaults to customer full name.',
    example: 'John Doe Loan',
  })
  @IsString()
  @IsOptional()
  accountName?: string;

  @ApiProperty({
    description: 'Principal amount in major currency (e.g. 50000.00)',
    example: '50000.00',
  })
  @IsNumericString({ min: 0, maxDecimalPlaces: 2 })
  principalAmount: string;

  @ApiProperty({ description: 'Loan tenor in months or periods', example: 12 })
  @IsInt()
  @Min(1)
  tenor: number;

  @ApiProperty({
    enum: LoanRepaymentFrequency,
    default: LoanRepaymentFrequency.Monthly,
  })
  @IsEnum(LoanRepaymentFrequency)
  repaymentFrequency: LoanRepaymentFrequency;

  @ApiProperty({ description: 'Interest rate percentage', example: 0.0 })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100)
  interestRate: number;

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
    default: ChargeCalculationType.Fixed,
  })
  @IsEnum(ChargeCalculationType)
  @IsOptional()
  chargeCalculationType?: ChargeCalculationType = ChargeCalculationType.Fixed;

  @ApiPropertyOptional({
    enum: ChargeTime,
    example: ChargeTime.Upfront,
    default: ChargeTime.Upfront,
  })
  @IsEnum(ChargeTime)
  @IsOptional()
  chargeTime?: ChargeTime = ChargeTime.Upfront;

  @ApiPropertyOptional({ enum: MoratoriumType, default: MoratoriumType.None })
  @IsEnum(MoratoriumType)
  @IsOptional()
  moratoriumType?: MoratoriumType = MoratoriumType.None;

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

  @ApiPropertyOptional({ description: 'Moratorium duration', default: 0 })
  @IsInt()
  @Min(0)
  @Max(100)
  @IsOptional()
  moratoriumPeriod?: number;

  @ApiPropertyOptional({
    example: moment().format(DATE_FORMAT),
    description: 'Override creation date (YYYY-MM-DD)',
  })
  @IsValidDate()
  @IsOptional()
  createdDate?: string;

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
    enum: InterestRateType,
    example: InterestRateType.DecliningBalance,
    default: InterestRateType.DecliningBalance,
  })
  @IsEnum(InterestRateType)
  @IsOptional()
  interestRateType?: InterestRateType;
}
