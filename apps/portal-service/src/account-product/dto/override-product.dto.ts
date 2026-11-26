import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { IsValidReference } from '@libs/common';

export class AccountOverrideItemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  field: string;

  @IsOptional()
  value?: string | number | boolean | null;

  @IsOptional()
  @IsString()
  @Length(1, 10)
  @IsValidReference()
  glCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string;
}

export class UpdateAccountOverridesDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((item: AccountOverrideItemDto) => item.field)
  @ValidateNested({ each: true })
  @Type(() => AccountOverrideItemDto)
  overrides: AccountOverrideItemDto[];
}
