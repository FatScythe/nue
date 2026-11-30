import { IsEnum, IsOptional, IsString } from 'class-validator';

import { CustomerTier } from '@libs/database/drizzle/enums';

export class ChangeCustomerTierDto {
  @IsEnum(CustomerTier)
  targetTier: CustomerTier;

  @IsOptional()
  @IsString()
  reason?: string;
}
