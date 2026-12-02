interface PgErrorLike {
  code?: string;
  constraint?: string;
  cause?: PgErrorLike;
}

export function extractPgError(error: unknown): {
  code?: string;
  constraint?: string;
} {
  const err = error as PgErrorLike | undefined;
  const code = err?.code ?? err?.cause?.code;
  const constraint = err?.constraint ?? err?.cause?.constraint;
  return { code, constraint };
}

export enum PgErrorCode {
  UniqueViolation = '23505',
  ForeignKeyViolation = '23503',
  NotNullViolation = '23502',
  CheckViolation = '23514',
  SerializationFailure = '40001',
  DeadlockDetected = '40P01',
}
