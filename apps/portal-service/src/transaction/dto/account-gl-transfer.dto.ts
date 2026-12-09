import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';

import { IsNumericString, IsValidReference } from '@libs/common';
import { TransferDirection } from '@libs/modules';

export class AccountGlTransferDto {
  @IsEnum(TransferDirection)
  @IsNotEmpty()
  direction: TransferDirection;

  @IsNumericString({
    min: 0,
    maxDecimalPlaces: 2,
  })
  @IsNotEmpty()
  amount: string;

  @IsUUID('7')
  @IsNotEmpty()
  accountId: string;

  @IsUUID('7')
  @IsNotEmpty()
  glAccountId: string;

  @IsString()
  @IsNotEmpty()
  @IsValidReference()
  reference: string;

  @IsString()
  @IsOptional()
  narration?: string;
}
