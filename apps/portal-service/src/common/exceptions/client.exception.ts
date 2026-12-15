import { HttpException, HttpStatus } from '@nestjs/common';

export class ClientException extends HttpException {
  constructor(
    message: string,
    public readonly errorCode: string = '',
    public readonly meta: { [key: string]: unknown } = {},
    status: HttpStatus = HttpStatus.BAD_REQUEST,
  ) {
    super(
      {
        message,
        meta,
        statusCode: status,
        errorCode,
        isClientError: true,
      },
      status,
    );
  }
}

export interface ThrowErrorOptions {
  message: string;
  code: string;
  httpStatus?: HttpStatus;
  details?: Record<string, unknown>;
}

export function throwClientError({
  message,
  code,
  httpStatus = HttpStatus.BAD_REQUEST,
  details,
}: ThrowErrorOptions): never {
  throw new ClientException(message, code, details, httpStatus);
}

export function throwBadRequest(
  message: string,
  code = 'BAD_REQUEST',
  details?: Record<string, unknown>,
): never {
  return throwClientError({
    message,
    code,
    httpStatus: HttpStatus.BAD_REQUEST,
    details,
  });
}

export function throwConflict(
  message: string,
  code = 'CONFLICT',
  details?: Record<string, unknown>,
): never {
  return throwClientError({
    message,
    code,
    httpStatus: HttpStatus.CONFLICT,
    details,
  });
}

export function throwForbidden(
  message: string = 'Cannot access resource(s)',
  code = 'FORBIDDEN',
  details?: Record<string, unknown>,
): never {
  return throwClientError({
    message,
    code,
    httpStatus: HttpStatus.FORBIDDEN,
    details,
  });
}

export function throwOfficeAccessDenied(
  message: string = 'You do not have access to the requested office',
  code = 'OFFICE_ACCESS_DENIED',
  details?: Record<string, unknown>,
): never {
  return throwForbidden(message, code, details);
}

export function throwUnAuthorized(
  code = 'UNAUTHORIZED',
  message: string = 'Invalid Credentials',
  details?: Record<string, unknown>,
): never {
  return throwClientError({
    message,
    code,
    httpStatus: HttpStatus.UNAUTHORIZED,
    details,
  });
}

export function throwNotFound(
  message: string = 'Cannot find resource',
  code = 'NOT_FOUND',
  details?: Record<string, unknown>,
): never {
  return throwClientError({
    message,
    code,
    httpStatus: HttpStatus.NOT_FOUND,
    details,
  });
}

export function throwServiceUnavailable(
  message: string = 'Request could not be processed, please try again later',
  code = 'SERVICE_UNAVAILABLE',
  details?: Record<string, unknown>,
): never {
  return throwClientError({
    message,
    code,
    httpStatus: HttpStatus.SERVICE_UNAVAILABLE,
    details,
  });
}
