import { Request } from 'express';

import { ApiReqUser, PortalReqUser } from '../types';

export interface PortalRequest extends Request {
  user?: PortalReqUser;
}

export interface ApiRequest extends Request {
  user?: ApiReqUser;
}
