import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { v7 as uuidv7 } from 'uuid';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import { JournalEntries } from '@libs/database/drizzle/schemas';
import { DbErrorPayload, DBTransaction } from '@libs/database/drizzle/types';
import { CoreException } from '@libs/common';

import { throwJournalEntryPgError } from '../../pg.error';

@Injectable()
export class JournalEntryRepository extends BaseRepository<
  typeof JournalEntries
> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, JournalEntries);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'JER',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'JOURNAL_ENTRY',
    });
  }

  async transformAndValidate(
    data: typeof JournalEntries.$inferInsert,
  ): Promise<typeof JournalEntries.$inferInsert> {
    const { tenantId, description, entryDate, createdBy } = data;

    if (!tenantId) {
      throw this.buildError({
        message: 'Tenant ID is required to record a journal entry',
      });
    }

    if (!description) {
      throw this.buildError({
        message: 'Description is required for a journal entry',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!entryDate) {
      throw this.buildError({
        message: 'Entry date is required for a journal entry',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!createdBy) {
      throw this.buildError({ message: 'Creator User ID is required' });
    }

    const now = new Date();

    return {
      ...data,
      id: data.id || uuidv7(),
      description: description.trim(),
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Fetch a journal entry by ID ensuring tenant isolation.
   */
  async findById(
    tenantId: number,
    id: string,
    tx?: DBTransaction,
  ): Promise<typeof JournalEntries.$inferSelect | null> {
    const client = this.getClient(tx);

    const result = await client
      .select()
      .from(JournalEntries)
      .where(
        and(eq(JournalEntries.tenantId, tenantId), eq(JournalEntries.id, id)),
      )
      .limit(1);

    return result[0] || null;
  }

  /**
   * Fetch journal entries linked to a specific user-facing transaction ID.
   */
  async findByTransactionId(
    tenantId: number,
    transactionId: string,
    tx?: DBTransaction,
  ): Promise<(typeof JournalEntries.$inferSelect)[]> {
    const client = this.getClient(tx);

    return await client
      .select()
      .from(JournalEntries)
      .where(
        and(
          eq(JournalEntries.tenantId, tenantId),
          eq(JournalEntries.transactionId, transactionId),
        ),
      );
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwJournalEntryPgError(error, payload, {
      layer: 'REPOSITORY',
    });
  }
}
