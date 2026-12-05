import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, Min, ValidateIf } from 'class-validator';

export class SwitchOfficeDto {
  @IsOptional()
  @Transform(({ value }) => {
    if (value === null || value === '' || value === 'null') {
      return null;
    }
    const parsed = Number(value);
    return Number.isInteger(parsed) ? parsed : value;
  })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  officeId?: number | null;
}
