import { IsEnum, IsOptional, IsString } from 'class-validator';

import { UserStatus } from '@libs/database';
import { PaginationParamDto } from '@libs/common/dto';

export class GetAllUsersDto extends PaginationParamDto {
  @IsOptional()
  @IsString({ message: 'Search query must be a string' })
  search?: string;

  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;
}
