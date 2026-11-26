import { IsEnum, IsOptional, IsString } from 'class-validator';

import { RoleStatus } from '@libs/database';
import { PaginationParamDto } from '@libs/common/dto';

export class GetAllRoles extends PaginationParamDto {
  @IsOptional()
  @IsString({ message: 'role name search query must be a string' })
  search?: string;

  @IsOptional()
  @IsEnum(RoleStatus)
  status?: RoleStatus;
}
