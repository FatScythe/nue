export enum ApiErrorCode {
  InternalServerError = 'INTERNAL_SERVER_ERROR',
  ServiceUnavailable = 'SERVICE_UNAVAILABLE',
  Unauthorized = 'UNAUTHORIZED',
  InvalidAuthKey = 'INVALID_AUTH_KEY',
  InvalidAccount = 'INVALID_ACCOUNT',
  InsufficientFunds = 'INSUFFICIENT_FUNDS',
  ValidationError = 'VALIDATION_ERROR',
  BadRequest = 'BAD_REQUEST',
  NotFound = 'NOT_FOUND',
  IpNotWhitelisted = 'IP_NOT_WHITELISTED',
  AccessForbidden = 'ACCESS_FORBIDDEN',
  Conflict = 'CONFLICT',
}
