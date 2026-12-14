import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export const RequestPath = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const request = ctx.switchToHttp().getRequest<{
      method: string;
      path?: string;
      originalUrl?: string;
      url?: string;
    }>();

    // Strip query string if falling back to originalUrl / url
    const rawPath =
      request.path ?? (request.originalUrl ?? request.url ?? '').split('?')[0];

    return `${request.method.toUpperCase()} ${rawPath}`;
  },
);
