import { IsOptional, IsUUID } from 'class-validator';

import { CreateGlAccountDto } from '@libs/common/dto';

export class CreatePortalGlAccountDto extends CreateGlAccountDto {
  @IsUUID('7')
  @IsOptional()
  parentGlId?: string;
}
