import { createParamDecorator, ExecutionContext } from '@nestjs/common';

import { containsSpecialChars, CoreException } from '@libs/common';

export interface IdempotencyKeyOptions {
  required?: boolean;
}
const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

export const IdempotencyKey = createParamDecorator(
  (
    options: IdempotencyKeyOptions | undefined,
    ctx: ExecutionContext,
  ): string | undefined => {
    const required = options?.required ?? false;
    const request = ctx
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const raw = request.headers['idempotency-key'];
    const key = Array.isArray(raw) ? raw[0] : raw;

    if (!key || key.trim().length === 0) {
      if (required) {
        throw new CoreException({
          message: 'Idempotency-Key header is required',
          code: 'INVALID_IDEMPOTENCY_KEY',
        });
      }

      return undefined;
    }

    const trimmed = key.trim();
    // check if it is valid ref...
    if (containsSpecialChars(trimmed)) {
      throw new CoreException({
        message:
          'Idempotency-Key header must contain only letters, numbers, hyphens (-), or underscores (_)',
        code: 'INVALID_IDEMPOTENCY_KEY',
      });
    }

    if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
      throw new CoreException({
        message: `Idempotency-Key header must not exceed ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
        code: 'INVALID_IDEMPOTENCY_KEY',
      });
    }

    return trimmed;
  },
);
