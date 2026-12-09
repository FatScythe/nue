import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import moment from 'moment';

import {
  AccountProductType,
  AccountStatus,
  ChargeCalculationType,
  ChargeTime,
  DEFAULT_ACC_PRODUCT_LOAN_ID,
  DEFAULT_ACC_PRODUCT_SAVINGS_ID,
  DEFAULT_BUSINESS_CUSTOMER_ID,
  DEFAULT_FEMALE_CUSTOMER_ID,
  InterestRateType,
  LoanRepaymentFrequency,
  MoratoriumType,
  RepaymentProcessingStrategy,
} from '@libs/database';
import { IsNumericString, IsValidDate, IsValidReference } from '@libs/common';
import { DATE_FORMAT } from '@libs/common/constant';

import { PaginationParamDto } from '../request.dto';

export class PlaceAccountRestrictionDto {
  @ApiProperty({
    description: 'Reason for placing account on (PND/PNC)',
    example: 'Suspicious activities',
  })
  @IsNotEmpty()
  @IsString()
  @Length(1, 2000)
  restrictionReason: string;
}

export class GetAccountsQueryDto extends PaginationParamDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customerId?: string;

  @ApiPropertyOptional({ enum: AccountProductType })
  @IsOptional()
  @IsEnum(AccountProductType)
  type?: AccountProductType;

  @ApiPropertyOptional({ enum: AccountStatus })
  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;
}

export class UpdateAccountDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 160 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  accountName?: string;

  @ApiPropertyOptional({ enum: AccountStatus })
  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;

  @ApiPropertyOptional({
    description: 'Activation effective date (YYYY-MM-DD)',
    example: moment().format(DATE_FORMAT),
  })
  @IsString()
  @IsOptional()
  activationDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  postNoDebit?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  postNoCredit?: boolean;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  restrictionReason?: string | null;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string | null;
}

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
    minLength: 1,
    maxLength: 120,
  })
  @IsOptional()
  @IsValidReference()
  @IsString()
  @Length(1, 120)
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
    minLength: 2,
    maxLength: 160,
  })
  @IsOptional()
  @Length(2, 160)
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
