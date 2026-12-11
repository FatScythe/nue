import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import moment from 'moment';

import { DEFAULT_MALE_ACCOUNT_ID, LienStatus } from '@libs/database';
import { IsValidDate, IsValidReference } from '@libs/common';

import { PaginationParamDto } from '../request.dto';

export class PlaceLienDto {
  @ApiProperty({
    example: DEFAULT_MALE_ACCOUNT_ID,
    description: 'Savings/Current account ID',
  })
  @IsUUID('7')
  @IsNotEmpty()
  accountId: string;

  @ApiProperty({
    example: '5000.50',
    description: 'Hold amount in minor units (kobo/cents)',
  })
  @IsNumberString()
  @IsNotEmpty()
  amount: string;

  @ApiPropertyOptional({
    example: 'Collateral hold for micro-loan #4920',
    description: 'Reason for placing hold',
  })
  @IsString()
  @IsOptional()
  reason?: string;

  @ApiProperty({
    example: 'LIEN-REF-2026-001',
    description: 'Unique reference string per tenant',
  })
  @IsValidReference()
  @IsString()
  @IsNotEmpty()
  reference: string;

  @ApiPropertyOptional({
    example: moment().add(1, 'day').toISOString(),
    description: 'Optional automated release date',
  })
  @IsDateString()
  @IsValidDate()
  @IsOptional()
  expiresAt?: string;
}

export class GetLiensQueryDto extends PaginationParamDto {
  @ApiPropertyOptional({
    description: 'Filter liens by account UUID v7',
    example: '0194f1c8-7a2b-7d90-9c1a-4f3e2d1c0b9a',
  })
  @IsOptional()
  @IsUUID(7)
  accountId?: string;

  @ApiPropertyOptional({
    description: 'Filter liens by account number',
    example: '0123456789',
  })
  @IsOptional()
  @IsString()
  accountNumber?: string;

  @ApiPropertyOptional({
    description: 'Filter liens by branch/office ID',
    example: 1,
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  officeId?: number;

  @ApiPropertyOptional({
    enum: LienStatus,
    description: 'Filter liens by status',
    example: LienStatus.Active,
  })
  @IsOptional()
  @IsEnum(LienStatus)
  status?: LienStatus;

  @ApiPropertyOptional({
    description: 'Filter by lien reference',
    example: 'LIEN-REF-001',
  })
  @IsOptional()
  @IsString()
  reference?: string;
}

export class GetAccountLiensQueryDto extends PaginationParamDto {
  @ApiPropertyOptional({
    enum: LienStatus,
    description: 'Filter account liens by status',
    example: LienStatus.Active,
  })
  @IsOptional()
  @IsEnum(LienStatus)
  status?: LienStatus;

  @ApiPropertyOptional({
    description: 'Filter account liens by reference',
    example: 'LIEN-REF-001',
  })
  @IsOptional()
  @IsString()
  reference?: string;
}
