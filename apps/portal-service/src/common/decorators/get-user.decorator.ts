import { createParamDecorator, ExecutionContext } from '@nestjs/common';

import { PortalReqUser } from '@libs/common';

export const GetUser = createParamDecorator(
  (data: keyof PortalReqUser | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();

    if (request.user) {
      return data ? request.user[data] : request.user;
    } else {
      return {};
    }
  },
);
