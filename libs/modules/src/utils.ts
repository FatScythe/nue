import { HttpStatus } from '@nestjs/common';

import { CoreException } from '@libs/common';

export const throwLibModuleError = ({
  code,
  message,
  module = 'MODULE',
  httpStatus = HttpStatus.SERVICE_UNAVAILABLE,
  details,
}: {
  code: string;
  message: string;
  module?: string;
  httpStatus?: HttpStatus;
  details?: Record<string, unknown>;
}): never => {
  throw new CoreException({
    code,
    message,
    httpStatus,
    details,
    layer: 'LIB',
    module,
  });
};
