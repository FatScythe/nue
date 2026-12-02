import { Expose } from 'class-transformer';

export class ActivateCustomerResponseDto {
  @Expose()
  message: string;
}
