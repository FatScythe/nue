import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPhoneNumber,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import moment from 'moment';

import {
  CustomerGender,
  CustomerStatus,
  CustomerType,
  DEFAULT_ACC_PRODUCT_SAVINGS_ID,
} from '@libs/database';
import { CustomerTier } from '@libs/database/drizzle/enums';
import { AddLoopEntryDto, PaginationParamDto } from '@libs/common/dto';
import {
  IsNumericString,
  IsValidDate,
  IsValidReference,
} from '@libs/common/validators';

export class CreateCustomerDto {
  @ApiProperty({
    enum: CustomerType,
    description: 'Type of customer being created',
    example: CustomerType.Individual,
  })
  @IsEnum(CustomerType)
  @IsString()
  @IsNotEmpty()
  type: CustomerType;

  @ApiProperty({
    enum: CustomerTier,
    description: 'Customer tier classification level',
    default: CustomerTier.TierZero,
    example: CustomerTier.TierOne,
  })
  @IsEnum(CustomerTier)
  @IsString()
  @IsNotEmpty()
  tierLevel: CustomerTier = CustomerTier.TierZero;

  @ApiPropertyOptional({
    description:
      'Flag indicating whether to immediately activate customer account',
    default: false,
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  activateCustomer?: boolean = false;

  @ApiProperty({
    description: 'Unique identifier of the assigned office',
    example: 1,
  })
  @IsInt()
  @IsOptional()
  officeId?: number;

  @ApiPropertyOptional({
    description:
      'Flag indicating whether to create an associated savings account, requires product id, optional opening balance and gl code',
    default: false,
    example: false,
  })
  @IsBoolean()
  @IsOptional()
  createSavingsAccount: boolean = false;

  @ApiPropertyOptional({
    description: 'Product Id for savings account to be created',
    default: null,
    example: DEFAULT_ACC_PRODUCT_SAVINGS_ID,
  })
  @ValidateIf((dto) => dto.createSavingsAccount)
  @IsNotEmpty()
  @IsString()
  @IsUUID('7')
  savingsAccountProductId?: string;

  @ApiPropertyOptional({
    description:
      'Cash/Vault GL code used to fund the opening balance (defaults to Main Cash Vault if omitted)',
    example: '1000-01',
  })
  @ValidateIf((dto) => dto.createSavingsAccount)
  @IsOptional()
  @IsValidReference()
  @IsString()
  cashGlCode?: string;

  @ValidateIf((dto) => dto.createSavingsAccount)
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
    description: 'Date of creation in YYYY-MM-DD format',
    example: moment().format('YYYY-MM-DD'),
  })
  @IsOptional()
  @IsValidDate()
  createdDate: string = moment().format('YYYY-MM-DD');

  @ApiPropertyOptional({
    description: 'Business name (Required if customer type is Corporate)',
    example: 'Acme Technologies Ltd',
  })
  @ValidateIf((dto) => dto.type === CustomerType.Corporate)
  @IsString()
  @IsNotEmpty()
  businessName: string;

  @ApiPropertyOptional({
    description:
      'Date of incorporation in YYYY-MM-DD format (Required if customer type is Corporate)',
    example: moment().subtract(5, 'years').format('YYYY-MM-DD'),
  })
  @ValidateIf((dto) => dto.type === CustomerType.Corporate)
  @IsValidDate()
  @IsNotEmpty()
  dateOfIncorporation: string;

  @ApiPropertyOptional({
    description:
      'Date of birth in YYYY-MM-DD format (Required if customer type is Individual)',
    example: moment().subtract(27, 'years').format('YYYY-MM-DD'),
  })
  @ValidateIf((dto) => dto.type === CustomerType.Individual)
  @IsValidDate()
  @IsNotEmpty()
  dateOfBirth: string;

  @ApiProperty({
    description: 'Primary contact email address',
    example: 'john.doe@example.com',
  })
  @IsNotEmpty()
  @IsEmail()
  emailAddress: string;

  @ApiPropertyOptional({
    enum: CustomerGender,
    description:
      'Gender of the customer (Applicable if customer type is Individual)',
    default: CustomerGender.Nil,
    example: CustomerGender.Male,
  })
  @ValidateIf((dto) => dto.type === CustomerType.Individual)
  @IsEnum(CustomerGender)
  @IsString()
  @IsNotEmpty()
  gender: CustomerGender = CustomerGender.Nil;

  @ApiPropertyOptional({
    description: 'External reference identifier from third-party systems',
    example: 'EXT-987654321',
  })
  @IsOptional()
  @IsValidReference()
  @IsString()
  externalId?: string;

  @ApiPropertyOptional({
    description: 'First name (Required if customer type is Individual)',
    example: 'John',
  })
  @ValidateIf((dto) => dto.type === CustomerType.Individual)
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @ApiPropertyOptional({
    description: 'Last name (Required if customer type is Individual)',
    example: 'Doe',
  })
  @ValidateIf((dto) => dto.type === CustomerType.Individual)
  @IsString()
  @IsNotEmpty()
  lastName: string;

  @ApiPropertyOptional({
    description: 'Middle name of the individual',
    example: 'Alexander',
  })
  @ValidateIf((dto) => dto.type === CustomerType.Individual)
  @IsString()
  @IsOptional()
  middleName?: string;

  @ApiProperty({
    description: 'Primary contact phone number',
    example: '+2348012345678',
  })
  @IsPhoneNumber()
  @IsNotEmpty()
  phoneNumber: string;

  @ApiProperty({
    description: 'State/Province of address',
    example: 'Lagos',
  })
  @IsString()
  @IsNotEmpty()
  state: string;

  @ApiProperty({
    description: 'Street address details',
    example: '123 Commercial Avenue',
  })
  @IsString()
  @IsNotEmpty()
  street: string;

  @ApiProperty({
    description: 'City of address',
    example: 'Ikeja',
  })
  @IsString()
  @IsNotEmpty()
  city: string;

  @ApiProperty({
    description: 'Country of address',
    example: 'Nigeria',
  })
  @IsString()
  @IsNotEmpty()
  country: string;
}

export class GetCustomersQueryDto extends PaginationParamDto {
  @ApiPropertyOptional({
    example: 'JOHN DO...',
    description: 'Search by name, email, or phone number',
  })
  @IsOptional()
  @IsString()
  @Transform(({ value }) => value?.trim())
  search?: string;

  @ApiPropertyOptional({ example: CustomerType.Individual, enum: CustomerType })
  @IsOptional()
  @IsEnum(CustomerType)
  type?: CustomerType;

  @ApiPropertyOptional({
    example: CustomerStatus.Active,
    enum: [
      CustomerStatus.Active,
      CustomerStatus.Deactivated,
      CustomerStatus.Frozen,
    ],
  })
  @IsOptional()
  @IsEnum([
    CustomerStatus.Active,
    CustomerStatus.Deactivated,
    CustomerStatus.Frozen,
  ])
  status?:
    CustomerStatus.Active | CustomerStatus.Deactivated | CustomerStatus.Frozen;
}

export class UpdateCustomerDto {
  @ApiPropertyOptional({ example: 'Abdul' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string | null;

  @ApiPropertyOptional({ example: 'Fahm' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string | null;

  @ApiPropertyOptional({ example: 'Olamide' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  middleName?: string | null;

  @ApiPropertyOptional({ example: '1998-04-15' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ enum: CustomerGender })
  @IsOptional()
  @IsEnum(CustomerGender)
  gender?: CustomerGender;

  @ApiPropertyOptional({ example: 'Example Ventures Ltd' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  businessName?: string | null;

  @ApiPropertyOptional({ example: '2020-01-10' })
  @IsOptional()
  @IsDateString()
  dateOfIncorporation?: string | null;

  @ApiPropertyOptional({ example: '+2348012345678' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phoneNumber?: string;

  @ApiPropertyOptional({ example: '14 Admiralty Way' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  street?: string;

  @ApiPropertyOptional({ example: 'Lekki' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ example: 'Lagos' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;

  @ApiPropertyOptional({ example: 'Nigeria' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @ApiPropertyOptional({ example: 'EXT-CUST-001' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  externalId?: string | null;
}

export class AddCustomerLoopEntryDto extends AddLoopEntryDto {
  @ApiPropertyOptional({
    description:
      'Whether to store this entry under the nested `metadata.kyc` namespace (applicable to customer records). Defaults to automatic detection for standard KYC keys.',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  isKyc?: boolean;
}

export class ChangeCustomerTierDto {
  @IsEnum(CustomerTier)
  targetTier: CustomerTier;

  @IsBoolean()
  @IsOptional()
  skipKycValidation: boolean = false;

  @IsOptional()
  @IsString()
  reason?: string;
}
