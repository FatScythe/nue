interface PgErrorLike {
  code?: string;
  constraint?: string;
  detail?: string;
  column?: string;
  cause?: PgErrorLike;
}

export function extractPgError(error: unknown): {
  pgCode?: string;
  pgConstraint?: string;
  pgDetail?: string;
  pgColumn?: string;
} {
  const err = error as PgErrorLike | undefined;

  return {
    pgCode: err?.code ?? err?.cause?.code,
    pgConstraint: err?.constraint ?? err?.cause?.constraint,
    pgDetail: err?.detail ?? err?.cause?.detail,
    pgColumn: err?.column ?? err?.cause?.column,
  };
}

export enum PgErrorCode {
  UniqueViolation = '23505',
  ForeignKeyViolation = '23503',
  NotNullViolation = '23502',
  CheckViolation = '23514',
  SerializationFailure = '40001',
  DeadlockDetected = '40P01',
}
