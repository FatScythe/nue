import { HttpStatus, Injectable } from '@nestjs/common';

import { ClientException } from '../common/exceptions';

@Injectable()
export class CustomerService {
  constructor() {}

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'CTS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }
}
