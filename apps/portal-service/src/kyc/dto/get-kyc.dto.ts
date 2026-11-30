import { IsEnum, IsOptional, IsString } from 'class-validator';

import { CustomerTier, CustomerType } from '@libs/database/drizzle/enums';
import { PaginationParamDto } from '@libs/common/dto';

export class GetKycTiersDto extends PaginationParamDto {
  @IsOptional()
  @IsEnum(CustomerTier)
  tier?: CustomerTier;

  @IsOptional()
  @IsEnum(CustomerType)
  customerType?: CustomerType;

  @IsOptional()
  @IsString()
  search?: string;
}
