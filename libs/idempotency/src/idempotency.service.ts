import { createHash } from 'crypto';
import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, lt } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import {
  DBClient,
  IdempotencyKeys,
  IdempotencyKeyStatus,
  PgErrorCode,
} from '@libs/database';
import { CoreException } from '@libs/common';

export type ClaimIdempotencyResult =
  | { action: 'PROCEED'; idempotencyKeyId: string }
  | { action: 'REPLAY'; statusCode: number; body: unknown };

const STALE_IN_PROGRESS_MS = 60_000; // 1min...
const KEY_TTL_MS = 24 * 60 * 60 * 1000; // 24hrs...

@Injectable()
export class IdempotencyService {
  constructor() {}

  computeRequestHash(payload: unknown): string {
    const canonical = this.canonicalize(payload);
    return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  }

  async claimOrReplay(
    tenantId: number,
    userId: string,
    requestPath: string,
    key: string,
    requestHash: string,
    db: DBClient,
  ): Promise<ClaimIdempotencyResult> {
    const expiresAt = new Date(Date.now() + KEY_TTL_MS);

    try {
      const [created] = await db
        .insert(IdempotencyKeys)
        .values({
          id: uuidv7(),
          tenantId,
          userId,
          requestPath,
          key,
          requestHash,
          status: IdempotencyKeyStatus.In_Progress,
          expiresAt,
        })
        .returning({ id: IdempotencyKeys.id });

      if (created) {
        return { action: 'PROCEED', idempotencyKeyId: created.id };
      }
    } catch (error: unknown) {
      if (!this.isUniqueViolation(error)) {
        throw error;
      }
    }

    const [existing] = await db
      .select()
      .from(IdempotencyKeys)
      .where(
        and(
          eq(IdempotencyKeys.tenantId, tenantId),
          eq(IdempotencyKeys.userId, userId),
          eq(IdempotencyKeys.requestPath, requestPath),
          eq(IdempotencyKeys.key, key),
        ),
      )
      .limit(1);

    if (!existing) {
      this.throwIdempotencyConflict();
    }

    if (existing.requestHash !== requestHash) {
      this.throwIdempotencyPayloadMismatch();
    }

    if (
      existing.status === IdempotencyKeyStatus.Completed ||
      existing.status === IdempotencyKeyStatus.Failed
    ) {
      return {
        action: 'REPLAY',
        statusCode: existing.responseStatus ?? 200,
        body: existing.responseBody,
      };
    }

    const now = new Date();
    const staleCutoff = new Date(now.getTime() - STALE_IN_PROGRESS_MS);
    if (existing.updatedAt >= staleCutoff) {
      this.throwIdempotencyConflict();
    }

    const reclaimed = await db
      .update(IdempotencyKeys)
      .set({ updatedAt: now })
      .where(
        and(
          eq(IdempotencyKeys.id, existing.id),
          eq(IdempotencyKeys.status, IdempotencyKeyStatus.In_Progress),
          lt(IdempotencyKeys.updatedAt, staleCutoff),
        ),
      )
      .returning({ id: IdempotencyKeys.id });

    if (reclaimed.length === 0) {
      this.throwIdempotencyConflict(undefined, { key, requestPath });
    }

    return { action: 'PROCEED', idempotencyKeyId: existing.id };
  }

  async markCompleted(
    db: DBClient,
    idempotencyKeyId: string,
    statusCode: number,
    body: unknown,
  ): Promise<void> {
    await db
      .update(IdempotencyKeys)
      .set({
        status: IdempotencyKeyStatus.Completed,
        responseStatus: statusCode,
        responseBody: body as Record<string, unknown> | null,
        updatedAt: new Date(),
      })
      .where(eq(IdempotencyKeys.id, idempotencyKeyId));
  }

  async markFailed(
    idempotencyKeyId: string,
    statusCode: number,
    body: unknown,
    db: DBClient,
  ): Promise<void> {
    await db
      .update(IdempotencyKeys)
      .set({
        status: IdempotencyKeyStatus.Failed,
        responseStatus: statusCode,
        responseBody: body as Record<string, unknown> | null,
        updatedAt: new Date(),
      })
      .where(eq(IdempotencyKeys.id, idempotencyKeyId));
  }

  private isUniqueViolation(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }
    const pgError = error as { code?: string; cause?: { code?: string } };
    return (
      pgError.code === PgErrorCode.UniqueViolation ||
      pgError.cause?.code === PgErrorCode.UniqueViolation
    );
  }

  private canonicalize(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.canonicalize(item));
    }
    if (value !== null && typeof value === 'object') {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        sorted[k] = this.canonicalize((value as Record<string, unknown>)[k]);
      }
      return sorted;
    }
    return value;
  }

  private throwIdempotencyConflict(
    message = 'A request with this Idempotency-Key is already in progress',
    details?: Record<string, unknown>,
  ): never {
    throw new CoreException({
      code: 'IDEMPOTENCY_CONFLICT',
      httpStatus: HttpStatus.CONFLICT,
      message,
      layer: 'LIB',
      module: 'IDEMPOTENCY',
      details,
    });
  }

  private throwIdempotencyPayloadMismatch(
    message = 'Idempotency-Key cannot be reused with a different request payload',
    details?: Record<string, unknown>,
  ): never {
    throw new CoreException({
      code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
      httpStatus: HttpStatus.UNPROCESSABLE_ENTITY,
      message,
      layer: 'LIB',
      module: 'IDEMPOTENCY',
      details,
    });
  }
}
