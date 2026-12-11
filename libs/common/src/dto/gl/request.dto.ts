import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import {
  GlCategory,
  GlNormalBalance,
  GlStatus,
  JournalEntryStatus,
} from '@libs/database';
import { IsValidReference, toOptionalBoolean } from '@libs/common';

import { PaginationParamDto } from '../request.dto';

export class CreateGlAccountDto {
  @ApiProperty({
    example: '1010',
    description: 'Unique ledger code per tenant',
  })
  @Length(1, 10)
  @IsValidReference()
  @IsNotEmpty()
  code: string;

  @ApiProperty({
    example: 'Cash and Cash Equivalents',
    description: 'Name of GL account',
  })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({
    enum: GlCategory,
    example: GlCategory.Asset,
    description: 'Accounting category',
  })
  @IsEnum(GlCategory)
  @IsNotEmpty()
  category: GlCategory;

  @ApiPropertyOptional({
    enum: GlNormalBalance,
    example: GlNormalBalance.Debit,
    description:
      'Normal balance type. Defaults automatically based on category if omitted.',
  })
  @IsEnum(GlNormalBalance)
  @IsOptional()
  normalBalance?: GlNormalBalance;

  @ApiPropertyOptional({
    example: '7010',
    description: 'Parent GL Code for sub-ledgers',
  })
  @Length(1, 10)
  @IsValidReference()
  @IsOptional()
  parentGlCode?: string;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Whether direct journal entries are allowed',
  })
  @IsBoolean()
  @IsOptional()
  allowDirectBooking?: boolean;
}

export class GetGlAccountsQueryDto extends PaginationParamDto {
  @ApiPropertyOptional({
    enum: GlCategory,
    description: 'Filter general ledgers by category',
    example: GlCategory.Asset,
  })
  @IsOptional()
  @IsEnum(GlCategory)
  category?: GlCategory;

  @ApiPropertyOptional({
    enum: GlStatus,
    description: 'Filter general ledgers by status',
    example: GlStatus.Active,
  })
  @IsOptional()
  @IsEnum(GlStatus)
  status?: GlStatus;

  @ApiPropertyOptional({
    description: 'Filter sub-ledgers by parent GL UUID v7',
    example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a',
  })
  @IsOptional()
  @IsUUID(7)
  parentId?: string;

  @ApiPropertyOptional({
    description: 'Filter by whether direct journal booking is allowed',
    example: true,
  })
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  allowDirectBooking?: boolean;

  @ApiPropertyOptional({
    description: 'Search by GL code or name (partial match)',
    example: '1010',
  })
  @IsOptional()
  @IsString()
  search?: string;
}

export class GetGlTransactionsQueryDto extends PaginationParamDto {
  @ApiPropertyOptional({
    enum: JournalEntryStatus,
    description: 'Filter journal entries by posting status',
    example: JournalEntryStatus.Posted,
  })
  @IsOptional()
  @IsEnum(JournalEntryStatus)
  status?: JournalEntryStatus;

  @ApiPropertyOptional({
    description: 'Include all sibling lines for each journal entry on the page',
    example: false,
  })
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  includeEntryLines?: boolean;
}

export class UpdateGlAccountDto {
  @ApiPropertyOptional({
    description: 'Unique general ledger code within the tenant',
    example: '1010',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  code?: string;

  @ApiPropertyOptional({
    description: 'Display name of the general ledger account',
    example: 'Cash in Vault',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({
    enum: GlCategory,
    description: 'General ledger category',
    example: GlCategory.Asset,
  })
  @IsOptional()
  @IsEnum(GlCategory)
  category?: GlCategory;

  @ApiPropertyOptional({
    enum: [GlStatus.Active, GlStatus.Inactive],
    description: 'General ledger operational status',
    example: GlStatus.Active,
  })
  @IsOptional()
  @IsEnum([GlStatus.Active, GlStatus.Inactive])
  status?: GlStatus.Active | GlStatus.Inactive;

  @ApiPropertyOptional({
    description: 'Parent GL UUID v7 (pass null to promote to a top-level GL)',
    nullable: true,
    example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID(7)
  parentGlId?: string | null;

  @ApiPropertyOptional({
    description: 'Parent GL code (alternative to parentId)',
    example: '1000',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  parentGlCode?: string;

  @ApiPropertyOptional({
    description: 'Whether direct booking is permitted on this GL',
    example: true,
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  allowDirectBooking?: boolean;
}
