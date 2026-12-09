import { IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

import { IsNumericString, IsValidReference } from '@libs/common';

export class AccountToAccountTransferDto {
  @IsUUID('7')
  @IsNotEmpty()
  senderAccountId: string;

  @IsUUID('7')
  @IsNotEmpty()
  receiverAccountId: string;

  @IsNumericString({
    min: 1,
    maxDecimalPlaces: 2,
  })
  @IsNotEmpty()
  amount: string;

  @IsNumericString({
    min: 1,
    maxDecimalPlaces: 2,
  })
  @IsOptional()
  fee?: string;

  @IsValidReference()
  @IsString()
  @IsNotEmpty()
  reference: string;

  @IsString()
  @IsOptional()
  narration?: string;
}
