import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { v7 as uuidv7 } from 'uuid';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import { JournalEntryLines } from '@libs/database/drizzle/schemas';
import { DbErrorPayload, DBTransaction } from '@libs/database/drizzle/types';
import { CoreException } from '@libs/common';

import { throwJournalEntryLinePgError } from '../../pg.error';

@Injectable()
export class JournalEntryLineRepository extends BaseRepository<
  typeof JournalEntryLines
> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, JournalEntryLines);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'JLR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;
    return new CoreException({
      message,
      code,
      httpStatus: httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'JOURNAL_ENTRY_LINE',
    });
  }

  async transformAndValidate(
    data: typeof JournalEntryLines.$inferInsert,
  ): Promise<typeof JournalEntryLines.$inferInsert> {
    const { journalEntryId, glAccountId, debit, credit, description } = data;

    if (!journalEntryId) {
      throw this.buildError({
        message: 'Journal Entry ID is required for a line item',
      });
    }

    if (!glAccountId) {
      throw this.buildError({
        message: 'GL Account ID is required for a line item',
      });
    }

    const debitVal = BigInt(debit ?? 0n);
    const creditVal = BigInt(credit ?? 0n);

    // Enforce XOR constraint: must be pure debit OR pure credit
    const isPureDebit = debitVal > 0n && creditVal === 0n;
    const isPureCredit = creditVal > 0n && debitVal === 0n;

    if (!isPureDebit && !isPureCredit) {
      throw this.buildError({
        message:
          'A journal line must have either debit > 0 or credit > 0, but not both or neither',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const now = new Date();
    return {
      ...data,
      id: data.id || uuidv7(),
      debit: debitVal,
      credit: creditVal,
      description: description ? description.trim() : null,
      createdAt: now,
    };
  }

  /**
   * Bulk insert multiple journal entry lines within a transaction.
   */
  async createMany(
    lines: (typeof JournalEntryLines.$inferInsert)[],
    tx?: DBTransaction,
  ): Promise<(typeof JournalEntryLines.$inferSelect)[]> {
    try {
      const client = this.getClient(tx);

      const validatedLines = await Promise.all(
        lines.map((line) => this.transformAndValidate(line)),
      );

      return await client
        .insert(JournalEntryLines)
        .values(validatedLines)
        .returning();
    } catch (error) {
      this.throwDbError(error);
    }
  }

  /**
   * Retrieve all line items for a given journal entry.
   */
  async findByJournalEntryId(
    journalEntryId: string,
    tx?: DBTransaction,
  ): Promise<(typeof JournalEntryLines.$inferSelect)[]> {
    const client = this.getClient(tx);

    return await client
      .select()
      .from(JournalEntryLines)
      .where(eq(JournalEntryLines.journalEntryId, journalEntryId));
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwJournalEntryLinePgError(error, payload, {
      layer: 'REPOSITORY',
    });
  }
}
