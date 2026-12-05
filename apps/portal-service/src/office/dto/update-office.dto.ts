import {
  IsInt,
  IsOptional,
  IsPhoneNumber,
  IsPositive,
  IsString,
  Length,
} from 'class-validator';

import { IsValidDate, IsValidReference } from '@libs/common';

export class UpdateOfficeDto {
  @IsString()
  @IsOptional()
  @Length(2, 70)
  name?: string;

  @IsString()
  @IsOptional()
  @Length(2, 70)
  @IsValidReference()
  code?: string;

  //   @IsOptional()
  //   @IsBoolean()
  //   isHeadOffice?: boolean;

  @IsPositive()
  @IsInt()
  @IsOptional()
  parentOfficeId?: number;

  @IsValidDate()
  @IsOptional()
  dateOfIncorporation?: string;

  @IsPhoneNumber()
  @IsOptional()
  phoneNumber?: string;

  @IsString()
  @IsOptional()
  @Length(2, 1024)
  addressLine1?: string;

  @IsString()
  @IsOptional()
  @Length(2, 1024)
  addressLine2?: string | null;
}
