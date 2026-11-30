import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  IsNumericString,
  IsValidDate,
  IsValidReference,
} from '@lib/common/src';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPhoneNumber,
  IsString,
  IsUUID,
  ValidateIf,
} from 'class-validator';
import moment from 'moment';

import { DEFAULT_ACC_PRODUCT_SAVINGS_ID } from '@libs/database';
import {
  CustomerGender,
  CustomerTier,
  CustomerType,
} from '@libs/database/drizzle/enums';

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
  @IsNotEmpty()
  officeId: number;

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
