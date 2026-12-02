import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import {
  IsDefined,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

export class PaginationParamDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 10;
}

export class AddLoopEntryDto {
  @ApiProperty({
    description:
      'The key/attribute name of the loop entry to attach to the record (e.g., Bvn, Nin, Nuban, ExternalRef).',
    example: 'Bvn',
    minLength: 2,
    maxLength: 20,
  })
  @IsString()
  @IsNotEmpty()
  @Length(2, 20)
  name: string;

  @ApiProperty({
    description:
      'The value associated with the loop entry key. Supports strings, numbers, booleans, or structured JSON objects.',
    example: '22334455667',
  })
  @IsDefined()
  value: unknown;
}
