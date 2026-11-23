import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsEnum, IsOptional, IsString } from 'class-validator';

import {
  AccountProductType,
  AccountStatus,
  DEFAULT_BUSINESS_CUSTOMER_ID,
} from '@libs/database';
import { PaginationParamDto } from '@libs/common/dto';

export class GetAccountsQueryDto extends PaginationParamDto {
  @ApiPropertyOptional({
    description: 'Unique identifier (UUID) of the customer',
    example: DEFAULT_BUSINESS_CUSTOMER_ID,
  })
  @IsString()
  @IsOptional()
  customerId?: string;

  @ApiPropertyOptional({
    enum: AccountProductType,
    example: AccountProductType.Savings,
  })
  @IsEnum(AccountProductType)
  @IsOptional()
  type?: AccountProductType;

  @ApiPropertyOptional({ enum: AccountStatus, example: AccountStatus.Closed })
  @IsEnum(AccountStatus)
  @IsOptional()
  status?: AccountStatus;

  @ApiPropertyOptional({
    description: 'Search by account number or account name',
  })
  @IsString()
  @IsOptional()
  search?: string;
}
