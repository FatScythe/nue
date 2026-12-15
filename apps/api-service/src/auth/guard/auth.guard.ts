import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

// ext-libs...
import { and, eq, SQL } from 'drizzle-orm';

import { UserRepository, Users, UserStatus, UserType } from '@libs/database';
// libs...
import { ApiRequest } from '@libs/common';

import { IS_NON_TOKEN, IS_PUBLIC_KEY } from '../../common/decorator';
import { ApiErrorCode } from '../../common/enums';
import {
  throwForbidden,
  throwInternalServerError,
  throwUnAuthorized,
} from '../../common/exception';
import { AuthService } from '../auth.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private authService: AuthService,
    private readonly userRepo: UserRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) return true;

    const isNoToken = this.reflector.getAllAndOverride<boolean>(IS_NON_TOKEN, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest<ApiRequest>();

    if (isNoToken) {
      return this.validateNonTokenRequest({
        request,
      });
    }

    return this.validateTokenRequest({ request });
  }

  async validateNonTokenRequest({
    request,
  }: {
    request: ApiRequest;
  }): Promise<boolean> {
    const rawKey = request.headers['nue-sec-key'] as
      string | string[] | undefined;

    const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;

    if (!key || !key.startsWith('nsk_') || key.length < 20) {
      throwUnAuthorized(
        {
          error_code: 'VNTR001',
        },
        'invalid credentials format',
        ApiErrorCode.InvalidAuthKey,
      );
    }

    const queryCondition = and(
      eq(Users.secretKey, key),
      eq(Users.status, UserStatus.Active),
      eq(Users.type, UserType.Api),
    ) as SQL;

    return this.validateRequest({ request, queryCondition });
  }

  async validateTokenRequest({
    request,
  }: {
    request: ApiRequest;
  }): Promise<boolean> {
    const authHeader = request.headers['authorization'];
    if (!authHeader?.startsWith('Bearer ')) {
      throwUnAuthorized(
        {
          error_code: 'VTR001',
        },
        undefined,
        ApiErrorCode.InvalidAuthKey,
      );
    }

    const token = authHeader.split(' ')[1];
    const decoded = await this.authService.validateToken(token);

    if (!decoded || !decoded.sub)
      throwForbidden('invalid or expired token', { error_code: 'VTR002' });

    const queryCondition = and(
      eq(Users.status, UserStatus.Active),
      eq(Users.id, decoded.sub),
      eq(Users.type, UserType.Api),
    ) as SQL;

    return this.validateRequest({ request, queryCondition });
  }

  async validateRequest({
    request,
    queryCondition,
  }: {
    request: ApiRequest;
    queryCondition: SQL<unknown>;
  }): Promise<boolean> {
    const user = await this.userRepo.findOneWithScope(queryCondition);
    if (!user) {
      throwUnAuthorized(
        {
          error_code: 'AVR001',
        },
        undefined,
        ApiErrorCode.InvalidAuthKey,
      );
    }

    if (user.whitelistedIps && user.whitelistedIps?.length) {
      const incomingIp =
        request.ip || (request.headers['x-forwarded-for'] as string);

      if (!incomingIp) {
        throwForbidden(undefined, { error_code: 'AVR002' });
      }

      const normalizedIp = incomingIp === '::1' ? '127.0.0.1' : incomingIp;

      const isAllowed = user.whitelistedIps.includes(normalizedIp);

      if (!isAllowed) {
        throwUnAuthorized(
          { error_code: 'AVR003', incomingIp },
          `IP address ${incomingIp} is not authorized for this secret key.`,
          ApiErrorCode.IpNotWhitelisted,
        );
      }
    }

    if (!user.id || !user.tenantId) {
      throwInternalServerError('user or organization context is missing', {
        error_code: 'AVR004',
      });
    }

    const reqUser = {
      id: user.id,
      secretKey: user.secretKey ?? '',
      whitelistedIps: user.whitelistedIps ?? [],
      type: user.type,
      scopes: user.scopes || [],
      tenantId: user.tenantId,
      officeId: user.officeId,
    };

    request['user'] = reqUser;

    return true;
  }
}
