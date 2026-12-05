import { IsInt, IsNotEmpty, IsPositive } from 'class-validator';

export class SetHeadOfficeDto {
  @IsInt()
  @IsPositive()
  @IsNotEmpty()
  previousHeadOfficeId: number;

  @IsInt()
  @IsPositive()
  @IsNotEmpty()
  newHeadOfficeId: number;
}
