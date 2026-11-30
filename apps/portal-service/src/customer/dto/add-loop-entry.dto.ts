import {
  IsBoolean,
  IsDefined,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';

export class AddCustomerLoopEntryDto {
  @IsString()
  @IsNotEmpty()
  @Length(2, 20)
  name: string;

  @IsDefined()
  value: unknown;

  @IsOptional()
  @IsBoolean()
  isKyc?: boolean;
}
