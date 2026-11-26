import { IsOptional, IsString } from 'class-validator';

import { PaginationParamDto } from '@libs/common/dto';

export class GetAllProducts extends PaginationParamDto {
  @IsOptional()
  @IsString({ message: 'code query must be a string' })
  code?: string;

  @IsOptional()
  @IsString({ message: 'name query must be a string' })
  name?: string;
}
