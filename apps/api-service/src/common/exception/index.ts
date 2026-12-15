import { HttpException, HttpStatus } from '@nestjs/common';

import { ApiErrorCode } from '../enums';

export default class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.constructor = ConfigError;
    Object.setPrototypeOf(this, ConfigError.prototype);
  }
}

export class ApiException extends HttpException {
  constructor(
    public readonly errorCode: ApiErrorCode,
    message: string,
    public readonly meta?: { error_code?: string; [key: string]: unknown },
    status: HttpStatus = HttpStatus.BAD_REQUEST,
  ) {
    super(
      {
        success: false,
        statusCode: status,
        errorCode,
        message,
        meta,
      },
      status,
    );
  }
}

export type ApiErrorMeta = {
  error_code?: string;
  [key: string]: unknown;
};

export function throwApiError(
  errorCode: ApiErrorCode,
  message: string,
  meta?: ApiErrorMeta,
  status: HttpStatus = HttpStatus.BAD_REQUEST,
): never {
  throw new ApiException(errorCode, message, meta, status);
}

export function throwBadRequest(
  message: string,
  meta?: ApiErrorMeta,
  errorCode: ApiErrorCode = ApiErrorCode.BadRequest,
): never {
  return throwApiError(errorCode, message, meta, HttpStatus.BAD_REQUEST);
}

export function throwUnAuthorized(
  meta?: ApiErrorMeta,
  message: string = 'invalid credentials',
  errorCode: ApiErrorCode = ApiErrorCode.Unauthorized,
): never {
  return throwApiError(errorCode, message, meta, HttpStatus.UNAUTHORIZED);
}

export function throwValidationError(
  message: string,
  meta?: ApiErrorMeta,
): never {
  return throwApiError(
    ApiErrorCode.ValidationError,
    message,
    meta,
    HttpStatus.BAD_REQUEST,
  );
}

export function throwForbidden(
  message: string = 'access forbidden',
  meta?: ApiErrorMeta,
  errorCode: ApiErrorCode = ApiErrorCode.AccessForbidden,
): never {
  return throwApiError(errorCode, message, meta, HttpStatus.FORBIDDEN);
}

export function throwConflict(
  message: string,
  meta?: ApiErrorMeta,
  errorCode: ApiErrorCode = ApiErrorCode.Conflict,
): never {
  return throwApiError(errorCode, message, meta, HttpStatus.CONFLICT);
}

export function throwNotFound(
  message: string,
  meta?: ApiErrorMeta,
  errorCode: ApiErrorCode = ApiErrorCode.NotFound,
): never {
  return throwApiError(errorCode, message, meta, HttpStatus.NOT_FOUND);
}

export function throwInvalidAccount(
  meta?: ApiErrorMeta,
  message: string = 'invalid account',
): never {
  return throwApiError(
    ApiErrorCode.InvalidAccount,
    message,
    meta,
    HttpStatus.NOT_FOUND,
  );
}

export function throwInternalServerError(
  message: string = 'request could not be processed. try again later',
  meta?: ApiErrorMeta,
): never {
  return throwApiError(
    ApiErrorCode.InternalServerError,
    message,
    meta,
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}

export function throwServiceUnavailable(
  message: string = 'service temporarily unavailable',
  meta?: ApiErrorMeta,
  errorCode: ApiErrorCode = ApiErrorCode.ServiceUnavailable,
): never {
  return throwApiError(
    errorCode,
    message,
    meta,
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}

export function throwOfficeAccessDenied(
  message: string = 'you do not have access to the requested office',
  meta?: ApiErrorMeta,
): never {
  return throwForbidden(message, {
    error_code: 'OFFICE_ACCESS_DENIED',
    ...meta,
  });
}
