import { HttpStatus, Injectable } from '@nestjs/common';

import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  SQL,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import moment from 'moment';
import { uuidv7 } from 'uuidv7';

import {
  AccountProducts,
  Accounts,
  DbClient,
  DBTransaction,
  extractPgError,
  GeneralLedgers,
  GlCategory,
  GlNormalBalance,
  GlStatus,
  IDX_GL_UNIQUE_TENANT_CODE,
  JournalEntries,
  JournalEntryLines,
  JournalEntryStatus,
  LoanDetails,
  PgErrorCode,
  RedisService,
  SavingsDetails,
  throwAccountPgError,
  throwGeneralLedgerPgError,
  throwJournalEntryLinePgError,
  throwJournalEntryPgError,
  throwTransactionPgError,
  TransactionCategory,
  Transactions,
  TransactionStatus,
} from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';
import {
  calculatePaginationMeta,
  Calculator,
  containsSpecialChars,
  CoreException,
  DATE_FORMAT,
  getDefaultNormalBalance,
  isDefined,
  isNumber,
  TransactionPayload,
  TransferPayload,
} from '@libs/common';
import { IdempotencyService } from '@libs/idempotency';

import { GAccountService } from '../account/account.service';
import { GKycService } from '../kyc/kyc.service';

export enum TransferDirection {
  AccountToGl = 'account_to_gl',
  GlToAccount = 'gl_to_account',
}

export interface GetGlsParams {
  tenantId: number;
  page?: number;
  limit?: number;
  category?: GlCategory;
  status?: GlStatus;
  parentId?: string | null;
  allowDirectBooking?: boolean;
  search?: string;
}

export interface UpdateGlParams {
  glId: string;
  tenantId: number;
  updatedBy: string;
  patch: {
    name?: string;
    code?: string;
    category?: GlCategory;
    status?: GlStatus;
    parentId?: string | null;
    allowDirectBooking?: boolean;
  };
}

export interface CreateGlParams {
  tenantId: number;
  code: string;
  name: string;
  category: GlCategory;
  normalBalance?: GlNormalBalance;
  status?: GlStatus;
  parentId?: string | null;
  isParentValidated?: boolean;
  allowDirectBooking?: boolean;
  createdBy: string;
  approvedBy?: string | null;
}

export interface GetGlTransactionsParams {
  glId: string;
  tenantId: number;
  page?: number;
  limit?: number;
  status?: JournalEntryStatus;
  includeEntryLines?: boolean;
}

export interface PostLedgerResult {
  journalId: string;
  transactionId: string | null;
  status: TransactionStatus;
  reference: string;
  postedAt: Date;
}

@Injectable()
export class GLedgerService {
  private readonly DP = 2;

  constructor(
    private readonly calc: Calculator,
    private readonly gAccountService: GAccountService,
    private readonly gKycService: GKycService,
  ) {}

  // centralize CoreException construction with fixed layer/module metadata...
  private throwError(data: {
    message: string;
    code?: string;
    httpStatus?: HttpStatus;
    details?: Record<string, unknown>;
  }): never {
    const { message, code, httpStatus, details } = data;
    throw new CoreException({
      code: code ?? 'GCS',
      message,
      layer: 'LIB',
      module: 'LEDGER',
      httpStatus: httpStatus ?? HttpStatus.BAD_REQUEST,
      details,
    });
  }

  async createGl(params: CreateGlParams, dbClient: DbClient) {
    const code = params.code.trim();
    const name = params.name.trim();

    if (!code || !name) {
      this.throwError({
        code: 'GL_INVALID_INPUT',
        message: 'general ledger code and name are required',
        details: { code, name },
      });
    }

    let parentId: string | null = params.parentId ?? null;

    if (parentId && !params.isParentValidated) {
      const [parentGl] = await dbClient
        .select({
          id: GeneralLedgers.id,
          parentId: GeneralLedgers.parentId,
        })
        .from(GeneralLedgers)
        .where(
          and(
            eq(GeneralLedgers.id, parentId),
            eq(GeneralLedgers.tenantId, params.tenantId),
            isNull(GeneralLedgers.deletedAt),
          ),
        )
        .limit(1);

      if (!parentGl) {
        this.throwError({
          code: 'GL_PARENT_NOT_FOUND',
          message: 'parent general ledger not found in tenant',
          details: { parentId },
        });
      }

      if (parentGl.parentId) {
        this.throwError({
          code: 'GL_PARENT_IS_SUBLEDGER',
          message: 'parent GL account is a sub ledger',
          details: { parentId },
        });
      }

      parentId = parentGl.id;
    }

    const status = params.status ?? GlStatus.Active;
    const normalBalance =
      params.normalBalance ?? getDefaultNormalBalance(params.category);

    try {
      const [created] = await dbClient
        .insert(GeneralLedgers)
        .values({
          id: uuidv7(),
          tenantId: params.tenantId,
          code,
          name,
          category: params.category,
          normalBalance,
          status,
          parentId,
          allowDirectBooking: params.allowDirectBooking ?? true,
          createdBy: params.createdBy,
          approvedBy:
            params.approvedBy !== undefined
              ? params.approvedBy
              : status === GlStatus.Active
                ? params.createdBy
                : null,
        })
        .returning();

      if (!created) {
        this.throwError({
          code: 'GL_CREATE_FAILED',
          message: 'unable to create general ledger account',
          httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
          details: { code },
        });
      }

      return created;
    } catch (error) {
      return throwGeneralLedgerPgError(error, { ...params }, { layer: 'LIB' });
    }
  }

  async getGls(params: GetGlsParams, dbClient: DbClient) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 10));
    const offset = (page - 1) * limit;

    const filters: (SQL | undefined)[] = [
      eq(GeneralLedgers.tenantId, params.tenantId),
      isNull(GeneralLedgers.deletedAt),
    ];

    if (params.category) {
      filters.push(eq(GeneralLedgers.category, params.category));
    }

    if (params.status) {
      filters.push(eq(GeneralLedgers.status, params.status));
    }

    if (!isDefined<string>(params.parentId)) {
      filters.push(isNull(GeneralLedgers.parentId));
    } else if (isDefined<string>(params.parentId)) {
      filters.push(eq(GeneralLedgers.parentId, params.parentId));
    }

    if (isDefined<boolean>(params.allowDirectBooking)) {
      filters.push(
        eq(GeneralLedgers.allowDirectBooking, params.allowDirectBooking),
      );
    }

    const search = params.search?.trim();
    if (search) {
      const pattern = `%${search}%`;
      const searchCond = or(
        ilike(GeneralLedgers.code, pattern),
        ilike(GeneralLedgers.name, pattern),
      );
      if (searchCond) {
        filters.push(searchCond);
      }
    }

    const whereClause = and(...filters);

    const [countTotal] = await dbClient
      .select({ count: sql`count(*)` })
      .from(GeneralLedgers)
      .where(whereClause);

    const rows = await dbClient
      .select()
      .from(GeneralLedgers)
      .where(whereClause)
      .limit(limit)
      .offset(offset)
      .orderBy(desc(GeneralLedgers.createdAt));

    return {
      data: rows,
      meta: calculatePaginationMeta(
        Number(countTotal[0]?.count ?? 0),
        page,
        limit,
      ),
    };
  }

  private computeNetMinor(
    debitMinor: bigint | string,
    creditMinor: bigint | string,
    normalBalance: GlNormalBalance,
  ): string {
    if (normalBalance === GlNormalBalance.Credit) {
      return this.calc.subtract(creditMinor, debitMinor);
    }

    return this.calc.subtract(debitMinor, creditMinor);
  }

  async getSingleGl({
    glId,
    tenantId,
    dbClient,
  }: {
    glId: string;
    tenantId: number;
    dbClient: DbClient;
  }) {
    const [gl] = await dbClient
      .select()
      .from(GeneralLedgers)
      .where(
        and(
          eq(GeneralLedgers.id, glId),
          eq(GeneralLedgers.tenantId, tenantId),
          isNull(GeneralLedgers.deletedAt),
        ),
      )
      .limit(1);

    if (!gl) {
      this.throwError({
        code: 'GL_NOT_FOUND',
        message: 'general ledger account not found',
        httpStatus: HttpStatus.NOT_FOUND,
        details: { glId },
      });
    }

    const debitMinor = gl.debit ?? 0n;
    const creditMinor = gl.credit ?? 0n;
    const netMinor = this.computeNetMinor(
      debitMinor,
      creditMinor,
      gl.normalBalance,
    );

    const {
      tenantId: _tenantId,
      deletedAt: _deletedAt,
      debit: _debit,
      credit: _credit,
      ...rest
    } = gl;

    return {
      ...rest,
      debit: this.calc.toMajorStr(debitMinor, this.DP),
      credit: this.calc.toMajorStr(creditMinor, this.DP),
      net: this.calc.toMajorStr(netMinor, this.DP),
    };
  }

  async getGlTransactions(params: GetGlTransactionsParams, dbClient: DbClient) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 10));
    const offset = (page - 1) * limit;

    await this.getSingleGl({
      glId: params.glId,
      tenantId: params.tenantId,
      dbClient,
    });

    const filters: (SQL | undefined)[] = [
      eq(JournalEntryLines.tenantId, params.tenantId),
      eq(JournalEntryLines.glAccountId, params.glId),
    ];

    if (params.status) {
      filters.push(eq(JournalEntries.status, params.status));
    }

    const whereClause = and(...filters);

    const [{ count: totalCount }] = await dbClient
      .select({ count: sql<number>`count(*)::int` })
      .from(JournalEntryLines)
      .innerJoin(
        JournalEntries,
        and(
          eq(JournalEntries.id, JournalEntryLines.journalEntryId),
          eq(JournalEntries.tenantId, params.tenantId),
        ),
      )
      .where(whereClause);

    const rows = await dbClient
      .select({
        line: JournalEntryLines,
        entry: JournalEntries,
      })
      .from(JournalEntryLines)
      .innerJoin(
        JournalEntries,
        and(
          eq(JournalEntries.id, JournalEntryLines.journalEntryId),
          eq(JournalEntries.tenantId, params.tenantId),
        ),
      )
      .where(whereClause)
      .limit(limit)
      .offset(offset)
      .orderBy(
        desc(JournalEntries.entryDate),
        desc(JournalEntryLines.createdAt),
      );

    let linesByEntryId = new Map<
      string,
      Array<{
        id: string;
        glAccountId: string;
        debit: string;
        credit: string;
        description: string | null;
      }>
    >();

    if (params.includeEntryLines && rows.length > 0) {
      const entryIds = [...new Set(rows.map((r) => r.entry.id))];

      const siblingLines = await dbClient
        .select()
        .from(JournalEntryLines)
        .where(
          and(
            eq(JournalEntryLines.tenantId, params.tenantId),
            inArray(JournalEntryLines.journalEntryId, entryIds),
          ),
        );

      linesByEntryId = new Map();
      for (const line of siblingLines) {
        const current = linesByEntryId.get(line.journalEntryId) ?? [];
        current.push({
          id: line.id,
          glAccountId: line.glAccountId,
          debit: this.calc.toMajorStr(line.debit, this.DP),
          credit: this.calc.toMajorStr(line.credit, this.DP),
          description: line.description,
        });
        linesByEntryId.set(line.journalEntryId, current);
      }
    }

    const total = Number(totalCount ?? 0);

    return {
      data: rows.map(({ line, entry }) => ({
        lineId: line.id,
        journalEntryId: entry.id,
        reference: entry.reference,
        entryDate: entry.entryDate,
        entryDescription: entry.description,
        lineDescription: line.description,
        status: entry.status,
        debit: this.calc.toMajorStr(line.debit, this.DP),
        credit: this.calc.toMajorStr(line.credit, this.DP),
        createdAt: line.createdAt,
        ...(params.includeEntryLines && {
          entryLines: linesByEntryId.get(entry.id) ?? [],
        }),
      })),
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async updateGl({
    params,
    glRecord,
    dbClient,
  }: {
    params: UpdateGlParams;
    glRecord?: typeof GeneralLedgers.$inferSelect;
    dbClient: DbClient;
  }) {
    const { glId, tenantId, updatedBy, patch } = params;

    const existing =
      glRecord ?? (await this.getSingleGl({ glId, tenantId, dbClient }));

    if (isDefined<string>(patch.parentId)) {
      if (patch.parentId === glId) {
        this.throwError({
          code: 'GL_INVALID_PARENT',
          message: 'a general ledger cannot be its own parent',
          details: { glId, parentId: patch.parentId },
        });
      }

      const [parentGl] = await dbClient
        .select()
        .from(GeneralLedgers)
        .where(
          and(
            eq(GeneralLedgers.id, patch.parentId),
            eq(GeneralLedgers.tenantId, tenantId),
            isNull(GeneralLedgers.deletedAt),
          ),
        )
        .limit(1);

      if (!parentGl) {
        this.throwError({
          code: 'GL_PARENT_NOT_FOUND',
          message: 'parent general ledger not found in tenant',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { glId, parentId: patch.parentId },
        });
      }
    }

    const nextCode = patch.code?.trim();
    const nextName = patch.name?.trim();
    const nextStatus = patch.status ?? existing.status;

    return await dbClient.transaction(async (tx) => {
      try {
        const [updated] = await tx
          .update(GeneralLedgers)
          .set({
            ...(isDefined<string>(nextCode) && { code: nextCode }),
            ...(isDefined<string>(nextName) && { name: nextName }),
            ...(isDefined<GlCategory>(patch.category) && {
              category: patch.category,
            }),
            ...(isDefined<GlStatus>(patch.status) && { status: patch.status }),
            ...(isDefined<string>(patch.parentId) && {
              parentId: patch.parentId,
            }),
            ...(isDefined<boolean>(patch.allowDirectBooking) && {
              allowDirectBooking: patch.allowDirectBooking,
            }),
            ...(nextStatus === GlStatus.Active &&
              !existing.approvedBy && {
                approvedBy: updatedBy,
              }),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(GeneralLedgers.id, glId),
              eq(GeneralLedgers.tenantId, tenantId),
              isNull(GeneralLedgers.deletedAt),
            ),
          )
          .returning();

        if (!updated) {
          this.throwError({
            code: 'GL_UPDATE_FAILED',
            message: 'failed to update general ledger record',
            httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
            details: { glId, tenantId },
          });
        }

        return updated;
      } catch (error) {
        if (error instanceof CoreException) {
          const { pgCode, pgConstraint } = extractPgError(error);
          if (
            pgCode === PgErrorCode.UniqueViolation &&
            pgConstraint === IDX_GL_UNIQUE_TENANT_CODE
          ) {
            this.throwError({
              code: 'GL_DUPLICATE_CODE',
              message: `GL code ${nextCode} already exists`,
              httpStatus: HttpStatus.CONFLICT,
              details: { glId, pgCode, pgConstraint },
            });
          }
        }

        throw error;
      }
    });
  }

  /**
   * Executes a multi-leg double-entry general ledger and account transfer.
   * Resolves accounts and GLs by ID, account number, or GL code, applies product/override
   * configurations via `GAccountService`, validates balances and posting rules, and persists
   * journal entries, GL lines, GL debit/credit balances, account updates, and transaction
   * records inside a transaction.
   *
   * @param payload - The transfer configuration containing reference number, comments,
   *                  optional fees, transaction date, and leg arrays (`debits`, `credits`, or `customerAccounts`).
   * @param context - The execution context containing user ID, account products?, account details?, office ID, and tenant ID.
   * @param db - Mandatory database or active transaction client (`DBTransaction | NodePgDatabase<typeof schema>`)
   *             used to execute the transfer atomically.
   * @param redisService - Redis service instance forwarded to KYC limit checks.
   *
   * @returns An object containing transaction and journal result identifiers, or structured error data.
   *
   * @throws {CoreException} TRANSFER_ITEM_LIMIT_EXCEEDED - Total payload items count exceeds the maximum limit of 100.
   * @throws {CoreException} INVALID_REFERENCE_NUMBER - Reference number is missing, empty, or exceeds 100 characters.
   * @throws {CoreException} INVALID_OPERATION_TYPE - Operation type is missing or invalid for hybrid GL-customer transactions.
   * @throws {CoreException} INVALID_CUSTOMER_ACCOUNTS_PAYLOAD - Customer accounts are combined with both debits and credits payloads (e.g., `INVALID_CUSTOMER_ACCOUNTS_PAYLOAD`).
   * @throws {CoreException} DEBITS_AND_CREDITS_REQUIRED - Missing required debits and/or credits payloads (e.g., `DEBITS_AND_CREDITS_REQUIRED`, `DEBITS_REQUIRED_FOR_CREDIT_OPERATION`, `CREDITS_REQUIRED_FOR_DEBIT_OPERATION`).
   * @throws {CoreException} INVALID_AMOUNT - An item contains a non-numeric, zero, or negative major amount string.
   * @throws {CoreException} DUPLICATE_ACCOUNT_ID - A duplicate account or GL identifier is present within the payload.
   * @throws {CoreException} AMBIGUOUS_ACCOUNT_IDENTIFIER - Both `accountId` and `accountNumber` are specified on a leg (e.g., `AMBIGUOUS_ACCOUNT_IDENTIFIER`, `AMBIGUOUS_GL_IDENTIFIER`, `AMBIGUOUS_LEG_IDENTIFIER`, `AMBIGUOUS_FEE_GL_IDENTIFIER`).
   * @throws {CoreException} MISSING_ACCOUNT_ID - A required account or GL identifier is missing on a leg or fee (e.g., `MISSING_ACCOUNT_ID`, `MISSING_ACCOUNT_OR_GL_ID`, `INVALID_FEE_GL_ID`).
   * @throws {CoreException} TRANSFER_UNBALANCED - Total debit amount does not equal total credit amount.
   * @throws {CoreException} INVALID_TRANSACTION_DATE_FORMAT - `transactionDate` does not match the expected date format (e.g., `INVALID_TRANSACTION_DATE_FORMAT`).
   * @throws {CoreException} ACCOUNT_NOT_FOUND - One or more target accounts do not exist or belong to the tenant.
   * @throws {CoreException} GL_ACCOUNT_NOT_FOUND - One or more target GL accounts do not exist or belong to the tenant.
   * @throws {CoreException} GL_ACCOUNT_INACTIVE - One or more target GL accounts are not active (e.g., `GL_ACCOUNT_INACTIVE`, `GL_ACCOUNT_DIRECT_BOOKING_NOT_ALLOWED`).
   * @throws {CoreException} DIRECT_BOOKING_NOT_ALLOWED - A target GL account restricts direct manual journal postings.
   * @throws {CoreException} FEE_NOT_ALLOWED_FOR_MULTI_LEG - A fee payload was provided on a non-direct account-to-account transfer (e.g., `FEE_NOT_ALLOWED_FOR_MULTI_LEG`).
   * @throws {CoreException} INSUFFICIENT_BALANCE - A debit account has insufficient available balance (bookBalance - lien + overdraft).
   * @throws {CoreException} MISSING_CONTROL_GL_ACCOUNT - A target account's product configuration lacks a control GL account (e.g., `MISSING_CONTROL_GL_ACCOUNT`).
   */
  async postMultiLegTransfer(
    payload: TransferPayload,
    context: {
      userId: string;
      officeId: number;
      tenantId: number;
      accountProducts?: (typeof AccountProducts.$inferSelect)[];
      accountDetails?: Array<
        typeof LoanDetails.$inferSelect | typeof SavingsDetails.$inferSelect
      >;
      requestPath: string;
      idempotencyKey?: string;
    },
    db: DbClient,
    redisService: RedisService,
    idempotencyService: IdempotencyService | null,
  ): Promise<PostLedgerResult> {
    const lockTtlSeconds = 300; // 5mins...
    const STATEMENT_TIMEOUT_MS = 5_000; // 5secs...
    const lockIdentifier = context.idempotencyKey ?? payload.referenceNumber;
    const lockKey = `idem:transfer:${context.tenantId}:${lockIdentifier}`;

    let lockAcquired = false;
    let idempotencyKeyId: string | undefined;

    try {
      try {
        lockAcquired = await redisService.setNX({
          key: lockKey,
          value: { status: 'in_progress', result: null },
          ttl: lockTtlSeconds,
        });
      } catch {
        this.throwError({
          message: 'unable to verify transaction idempotency at this moment',
          code: 'IDEMPOTENCY_CHECK_FAILED',
          httpStatus: HttpStatus.SERVICE_UNAVAILABLE,
          details: { referenceNumber: payload.referenceNumber },
        });
      }

      if (!lockAcquired) {
        this.throwError({
          message: 'duplicate transaction reference is already being processed',
          code: 'DUPLICATE_TRANSACTION',
          httpStatus: HttpStatus.CONFLICT,
          details: { referenceNumber: payload.referenceNumber },
        });
      }

      if (context.idempotencyKey && idempotencyService) {
        const requestHash = idempotencyService.computeRequestHash(payload);
        const claim = await idempotencyService.claimOrReplay(
          context.tenantId,
          context.userId,
          context.requestPath,
          context.idempotencyKey,
          requestHash,
          db,
        );

        if (claim.action === 'REPLAY') {
          return claim.body as PostLedgerResult;
        }

        idempotencyKeyId = claim.idempotencyKeyId;
      }

      const dbClient = db as unknown as NodePgDatabase<typeof schema>;
      const prepared = this.validateAndTransformPayload(payload);

      const executeTransfer = async (tx: DbClient) => {
        const txClient = tx as unknown as DBTransaction;
        const { userId, tenantId, officeId } = context;
        const {
          MAX_TRNX_ITEM_LIMIT,
          effectiveExtractedPayload,
          feeAmountMajor,
          feeAmountMinor,
          feeGlRef,
          transactionAt,
          allAccountRefs,
          accountIdsToQuery,
          accountNumbersToQuery,
          glIdsToQuery,
          glCodesToQuery,
          toCanonicalKey,
        } = prepared;

        // scope statement_timeout to the active transaction so it automatically resets on completion/rollback...
        await txClient.execute(
          sql`SET LOCAL statement_timeout = ${sql.raw(String(STATEMENT_TIMEOUT_MS))}`,
        );

        const accountConditions = [
          accountIdsToQuery.length > 0
            ? inArray(Accounts.id, accountIdsToQuery)
            : undefined,
          accountNumbersToQuery.length > 0
            ? inArray(Accounts.accountNumber, accountNumbersToQuery)
            : undefined,
        ].filter(Boolean);

        const fetchedAccounts =
          accountConditions.length > 0
            ? await txClient
                .select()
                .from(Accounts)
                .where(
                  and(
                    eq(Accounts.tenantId, tenantId),
                    isNull(Accounts.deletedAt),
                    or(...accountConditions),
                  ),
                )
                .limit(MAX_TRNX_ITEM_LIMIT)
                .for('update')
            : [];

        // map each requested account ref (by id or accountNumber) to its locked Accounts row...
        const refToAccount = new Map<string, typeof Accounts.$inferSelect>();
        const missingAccountLabels: string[] = [];

        for (const [key, ref] of allAccountRefs.entries()) {
          const matched =
            ref.kind === 'accountId'
              ? fetchedAccounts.find((a) => a.id === ref.value)
              : fetchedAccounts.find((a) => a.accountNumber === ref.value);

          if (!matched) {
            missingAccountLabels.push(ref.value);
          } else {
            refToAccount.set(key, matched);
          }
        }

        if (missingAccountLabels.length > 0) {
          this.throwError({
            code: 'ACCOUNT_NOT_FOUND',
            message: `invalid account identifier(s): ${missingAccountLabels.slice(0, 5).join(', ')}`,
            httpStatus: HttpStatus.NOT_FOUND,
            details: {
              missingAccountIds: missingAccountLabels,
              foundCount: fetchedAccounts.length,
            },
          });
        }

        const glConditions = [
          glIdsToQuery.length > 0
            ? inArray(GeneralLedgers.id, glIdsToQuery)
            : undefined,
          glCodesToQuery.length > 0
            ? inArray(GeneralLedgers.code, glCodesToQuery)
            : undefined,
        ].filter(Boolean);

        // when fetching GLs earlier in executeTransfer, include debit, credit, and required columns...
        const fetchedGls =
          glConditions.length > 0
            ? await txClient
                .select()
                .from(GeneralLedgers)
                .where(
                  and(
                    eq(GeneralLedgers.tenantId, tenantId),
                    isNull(GeneralLedgers.deletedAt),
                    or(...glConditions),
                  ),
                )
                .limit(MAX_TRNX_ITEM_LIMIT)
                .for('update')
            : [];

        // map each requested GL ref (by id or code) to its GL row...
        const refToGl = new Map<string, (typeof fetchedGls)[number]>();
        const missingGlLabels: string[] = [];
        const inactiveGlLabels: string[] = [];
        const indirectBookingGlLabels: string[] = [];

        for (const [key, ref] of prepared.allGlRefs.entries()) {
          const matched =
            ref.kind === 'glAccountId'
              ? fetchedGls.find((g) => g.id === ref.value)
              : fetchedGls.find((g) => g.code === ref.value);

          if (!matched) {
            missingGlLabels.push(ref.value);
          } else if (matched.status !== GlStatus.Active) {
            inactiveGlLabels.push(ref.value);
          } else if (!matched.allowDirectBooking) {
            indirectBookingGlLabels.push(ref.value);
          } else {
            refToGl.set(key, matched);
          }
        }

        if (missingGlLabels.length > 0) {
          this.throwError({
            code: 'GL_ACCOUNT_NOT_FOUND',
            message: `invalid GL account identifier(s): ${missingGlLabels.slice(0, 5).join(', ')}`,
            httpStatus: HttpStatus.NOT_FOUND,
            details: {
              glAccountIds: missingGlLabels,
              foundCount: fetchedGls.length,
            },
          });
        }

        if (inactiveGlLabels.length > 0) {
          this.throwError({
            code: 'GL_ACCOUNT_INACTIVE',
            message: `inactive GL account identifier(s): ${inactiveGlLabels.slice(0, 5).join(', ')}`,
            httpStatus: HttpStatus.BAD_REQUEST,
            details: {
              glAccountIds: inactiveGlLabels,
              activeGlCount: fetchedGls.length,
            },
          });
        }

        if (indirectBookingGlLabels.length > 0) {
          this.throwError({
            code: 'GL_ACCOUNT_DIRECT_BOOKING_NOT_ALLOWED',
            message: `direct booking not allowed for GL account identifier(s): ${indirectBookingGlLabels.slice(0, 5).join(', ')}`,
            httpStatus: HttpStatus.BAD_REQUEST,
            details: {
              glAccountIds: indirectBookingGlLabels,
              activeGlCount: fetchedGls.length,
            },
          });
        }

        const resolvedFeeGlId = feeGlRef
          ? (refToGl.get(toCanonicalKey(feeGlRef))?.id ?? null)
          : null;

        // resolve product & detail configs for all accounts via GAccountService...
        type ResolvedAccountEntry = {
          key: string;
          isDebitLeg: boolean;
          amountMinor: bigint;
          account: typeof Accounts.$inferSelect;
          product: Partial<typeof AccountProducts.$inferSelect> | null;
          loanDetails: typeof LoanDetails.$inferSelect | null;
          savingsDetails: typeof SavingsDetails.$inferSelect | null;
          controlGlAccountId: string | null;
        };

        const resolvedAccounts: ResolvedAccountEntry[] = [];
        const { accountProducts, accountDetails } = context;
        const productItems = new Map<
          string,
          typeof AccountProducts.$inferSelect
        >(
          Array.isArray(accountProducts)
            ? accountProducts.map((p) => [p.id, p])
            : [],
        );
        const accountDetailItems = new Map<
          string,
          typeof LoanDetails.$inferSelect | typeof SavingsDetails.$inferSelect
        >(
          Array.isArray(accountDetails)
            ? accountDetails.map((d) => [d.accountId, d])
            : [],
        );

        for (const [key, amountMinor] of Object.entries(
          effectiveExtractedPayload.legAmounts,
        )) {
          const account = refToAccount.get(key);
          if (!account) continue;

          const isDebitLeg =
            effectiveExtractedPayload.debitAccountRefs.has(key);

          await this.gKycService.checkCustomerLimits(
            {
              accountId: account.id,
              amountMajor: isDebitLeg
                ? this.calc.toMajorStr(
                    this.calc.add(amountMinor, feeAmountMinor),
                  )
                : this.calc.toMajorStr(amountMinor),
              customerId: account.customerId,
              direction: isDebitLeg ? 'debit' : 'credit',
              tenantId,
              accountBookBalanceMajor: this.calc.toMajorStr(
                account.bookBalance,
              ),
              referenceDate: transactionAt,
            },
            db,
            redisService,
            this.calc,
          );

          const { product, loanDetails, savingsDetails } =
            await this.gAccountService.resolveAccountDetailsWithConfig({
              accountId: account.id,
              tenantId,
              product: productItems.get(account.productId),
              accountDetails: accountDetailItems.get(account.id),
              account,
              officeId: isDebitLeg ? officeId : null,
              tx,
            });

          if (!productItems.get(account.productId) && product) {
            productItems.set(product.id ?? account.productId, product);
          }

          if (
            !accountDetailItems.get(account.id) &&
            (loanDetails || savingsDetails)
          ) {
            accountDetailItems.set(
              account.id,
              (savingsDetails || loanDetails)!,
            );
          }

          // control GL resolves from product template (or loan/savings detail override if present)...
          const controlGlAccountId =
            product?.controlGlAccountId ??
            (
              savingsDetails as {
                controlGlAccountId?: string | null;
              } | null
            )?.controlGlAccountId ??
            null;

          resolvedAccounts.push({
            key,
            isDebitLeg,
            amountMinor,
            account,
            product: product!,
            loanDetails,
            savingsDetails,
            controlGlAccountId,
          });
        }

        // fee adds 1 GL to refToGl, so expect 1 resolved GL when fee is present...
        const expectedGlCount = payload.fee ? 1 : 0;

        // if it is a direct account to account transfer...
        const isAcctToAcctTransfer =
          refToGl.size === expectedGlCount &&
          resolvedAccounts.length === 2 &&
          effectiveExtractedPayload.debitAccountRefs.size === 1 &&
          effectiveExtractedPayload.creditAccountRefs.size === 1;

        // throw if a fee was supplied on a multi-leg / non-1-to-1 transfer...
        if (payload.fee && !isAcctToAcctTransfer) {
          this.throwError({
            code: 'FEE_NOT_ALLOWED_FOR_MULTI_LEG',
            message:
              'fee payload is only allowed for direct account-to-account transfers',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { isAcctToAcctTransfer, feeAmount: feeAmountMajor },
          });
        }

        const isSingleAccountToGl = resolvedAccounts.length === 1;
        const transactionId =
          isAcctToAcctTransfer || isSingleAccountToGl ? uuidv7() : null;

        const journalInsertData = {
          id: uuidv7(),
          tenantId: tenantId!,
          reference: payload.referenceNumber,
          transactionId,
          entryDate: transactionAt,
          description: payload?.comments || `bulk transfer`,
          status: JournalEntryStatus.Posted,
          officeId,
          createdBy: userId,
          approvedBy: userId,
        };
        let journal: typeof JournalEntries.$inferSelect | undefined;
        try {
          [journal] = await txClient
            .insert(JournalEntries)
            .values(journalInsertData)
            .returning();
        } catch (error) {
          throwJournalEntryPgError(error, journalInsertData, { layer: 'LIB' });
        }

        if (!journal)
          this.throwError({
            code: 'JOURNAL_ERROR',
            message: 'unable to create journal entry to complete transaction',
            httpStatus: HttpStatus.SERVICE_UNAVAILABLE,
          });

        const accountUpdates: Array<typeof Accounts.$inferSelect> = [];
        const glLines: Array<typeof JournalEntryLines.$inferInsert> = [];
        const transactionItems: Array<typeof Transactions.$inferInsert> = [];

        for (const entry of resolvedAccounts) {
          const {
            account,
            product,
            loanDetails,
            savingsDetails,
            amountMinor,
            isDebitLeg,
            controlGlAccountId,
          } = entry;

          // total deduction from sender = principal + fee...
          const isFeeDebit = Boolean(isDebitLeg && payload.fee);

          const totalDebitAmount = isFeeDebit
            ? this.calc.add(amountMinor, feeAmountMinor)
            : amountMinor;

          // resolve available balance using product/detail overdraft config...
          const availableBalance =
            await this.gAccountService.resolveAvailableBalance({
              account: {
                ...account,
                tenantId,
              },
              product,
              accountDetails: savingsDetails ?? loanDetails,
              tx,
            });

          const baseAvailableBalance = BigInt(
            this.calc.subtract(account.bookBalance, account.lienAmount),
          );
          const overdraftLimitMinor = this.calc.isGreaterThan(
            availableBalance,
            baseAvailableBalance,
          )
            ? BigInt(this.calc.subtract(availableBalance, baseAvailableBalance))
            : 0n;

          // validate debit leg account balance...
          if (
            isDebitLeg &&
            this.calc.isLessThan(availableBalance, totalDebitAmount)
          ) {
            this.throwError({
              code: 'INSUFFICIENT_BALANCE',
              message: `insufficient balance for debit account: ${account.id}, amount to be debited: ${this.calc.toMajorStr(amountMinor, this.DP)}, available account balance: ${this.calc.toMajorStr(availableBalance, this.DP)}, account book balance: ${this.calc.toMajorStr(account.bookBalance, this.DP)}`,
              httpStatus: HttpStatus.BAD_REQUEST,
              details: {
                accountId: account.id,
                requiredAmount: this.calc.toMajorStr(totalDebitAmount, this.DP),
                transferAmount: this.calc.toMajorStr(amountMinor, this.DP),
                feeAmount: isFeeDebit
                  ? this.calc.toMajorStr(feeAmountMinor, this.DP)
                  : '0',
                availableBalance: this.calc.toMajorStr(
                  availableBalance,
                  this.DP,
                ),
                overdraftLimit: this.calc.toMajorStr(
                  overdraftLimitMinor,
                  this.DP,
                ),
              },
            });
          }

          if (!controlGlAccountId) {
            this.throwError({
              code: 'MISSING_CONTROL_GL_ACCOUNT',
              message: `missing control GL account on product config for account: ${account.id}`,
              httpStatus: HttpStatus.BAD_REQUEST,
              details: {
                accountId: account.id,
                productId: account.productId,
              },
            });
          }

          const newBookBalance = isDebitLeg
            ? this.calc.subtract(account.bookBalance, totalDebitAmount)
            : this.calc.add(account.bookBalance, amountMinor);

          accountUpdates.push({
            ...account,
            bookBalance: BigInt(newBookBalance),
            updatedAt: transactionAt,
          });

          glLines.push({
            id: uuidv7(),
            tenantId: tenantId,
            journalEntryId: journal.id,
            glAccountId: controlGlAccountId,
            debit: BigInt(isDebitLeg ? amountMinor : '0'),
            credit: BigInt(isDebitLeg ? '0' : amountMinor),
            description: payload.comments,
            createdAt: transactionAt,
          });

          if (isFeeDebit) {
            glLines.push({
              id: uuidv7(),
              tenantId: tenantId,
              journalEntryId: journal.id,
              glAccountId: controlGlAccountId,
              debit: feeAmountMinor,
              credit: BigInt('0'),
              description: `Fee Debit: ${payload.comments}`,
              createdAt: transactionAt,
            });
          }

          // handle 1-to-1 transfer vs multi-leg inside the loop...
          if (isAcctToAcctTransfer) {
            if (transactionItems.length === 0) {
              // first account iteration: create the single transaction row...
              transactionItems.push({
                id: transactionId!,
                tenantId,
                senderAccountId: isDebitLeg ? account.id : null,
                receiverAccountId: isDebitLeg ? null : account.id,
                amount: amountMinor,
                fee: payload.fee ? feeAmountMinor : BigInt('0'),
                category: TransactionCategory.Transfer,
                status: TransactionStatus.Successful,
                reference: payload.referenceNumber,
                narration: payload.comments,
                officeId,
                createdBy: userId,
                approvedBy: userId,
                createdAt: transactionAt,
                updatedAt: transactionAt,
              });
            } else {
              // second account iteration: populate the remaining side directly...
              if (isDebitLeg) {
                transactionItems[0].senderAccountId = account.id;
                transactionItems[0].officeId = officeId ?? account.officeId;
              } else {
                transactionItems[0].receiverAccountId = account.id;
              }
            }
          } else {
            // multi-leg / gl transfers: push separate leg per account...
            transactionItems.push({
              id: isSingleAccountToGl ? transactionId! : uuidv7(),
              tenantId,
              senderAccountId: isDebitLeg ? account.id : null,
              receiverAccountId: isDebitLeg ? null : account.id,
              amount: amountMinor,
              fee: BigInt('0'),
              category: TransactionCategory.Transfer,
              status: TransactionStatus.Successful,
              reference: isSingleAccountToGl
                ? payload.referenceNumber
                : `${payload.referenceNumber}_${isDebitLeg ? 'DR' : 'CR'}_${account.id}`,
              narration: payload.comments,
              officeId: isDebitLeg
                ? (officeId ?? account.officeId)
                : account.officeId,
              createdBy: userId,
              approvedBy: userId,
              createdAt: transactionAt,
              updatedAt: transactionAt,
            });
          }

          // TODO: PUSH TO QUEUE FOR NOTIFICATION...
        }

        // track processed GL IDs so duplicate GL references across ID and code don't double-post...
        const processedGlIds = new Set<string>();

        for (const [key, gl] of refToGl.entries()) {
          // validate directBooking check for each gl...
          if (!gl.allowDirectBooking) {
            this.throwError({
              code: 'DIRECT_BOOKING_NOT_ALLOWED',
              message: `gl account ${gl.id} does not allow direct manual booking`,
              httpStatus: HttpStatus.BAD_REQUEST,
              details: {
                glAccountId: gl.id,
                glCode: gl.code,
                glName: gl.name,
              },
            });
          }

          if (processedGlIds.has(gl.id)) {
            continue;
          }
          processedGlIds.add(gl.id);

          const regularAmountMinor = effectiveExtractedPayload.legAmounts[key];
          if (regularAmountMinor) {
            const isDebitLeg = effectiveExtractedPayload.debitGlRefs.has(key);
            glLines.push({
              id: uuidv7(),
              tenantId: tenantId,
              journalEntryId: journal.id,
              glAccountId: gl.id,
              debit: BigInt(isDebitLeg ? regularAmountMinor : '0'),
              credit: BigInt(isDebitLeg ? '0' : regularAmountMinor),
              description: payload.comments,
              createdAt: transactionAt,
            });
          }

          if (resolvedFeeGlId && resolvedFeeGlId === gl.id) {
            glLines.push({
              id: uuidv7(),
              tenantId: tenantId,
              journalEntryId: journal.id,
              glAccountId: gl.id,
              debit: this.calc.toMinor('0'),
              credit: feeAmountMinor,
              description: `Transfer Fee - ${payload.comments}`,
              createdAt: transactionAt,
            });
          }

          // TODO: PUSH TO QUEUE FOR NOTIFICATION...
        }

        if (glLines.length > 0) {
          try {
            await txClient.insert(JournalEntryLines).values(glLines);
          } catch (error) {
            throwJournalEntryLinePgError(error, glLines, {
              layer: 'LIB',
            });
          }

          // aggregate debit and credit deltas per GL account...
          const glBalanceDeltas = new Map<
            string,
            { debitDelta: bigint; creditDelta: bigint }
          >();

          for (const line of glLines) {
            const glId = line.glAccountId;
            const current = glBalanceDeltas.get(glId) ?? {
              debitDelta: 0n,
              creditDelta: 0n,
            };

            glBalanceDeltas.set(glId, {
              debitDelta: BigInt(
                this.calc.add(current.debitDelta, line.debit ?? 0n),
              ),
              creditDelta: BigInt(
                this.calc.add(current.creditDelta, line.credit ?? 0n),
              ),
            });
          }

          const glById = new Map(fetchedGls.map((g) => [g.id, g]));
          const glUpdates = Array.from(glBalanceDeltas.entries())
            .map(([glId, delta]) => {
              const gl = glById.get(glId);
              if (!gl) return null;

              return {
                ...gl,
                debit: BigInt(this.calc.add(gl.debit, delta.debitDelta)),
                credit: BigInt(this.calc.add(gl.credit, delta.creditDelta)),
                updatedAt: transactionAt,
              };
            })
            .filter((item) => item !== null);

          if (glUpdates.length > 0) {
            try {
              await txClient
                .insert(GeneralLedgers)
                .values(glUpdates)
                .onConflictDoUpdate({
                  target: GeneralLedgers.id,
                  set: {
                    debit: sql`EXCLUDED.debit`,
                    credit: sql`EXCLUDED.credit`,
                    updatedAt: transactionAt,
                  },
                });
            } catch (error) {
              throwGeneralLedgerPgError(error, glUpdates, { layer: 'LIB' });
            }
          }
        }

        if (transactionItems.length > 0) {
          try {
            await txClient.insert(Transactions).values(transactionItems);
          } catch (error) {
            throwTransactionPgError(error, transactionItems, { layer: 'LIB' });
          }
        }
        if (accountUpdates.length > 0) {
          try {
            await txClient
              .insert(Accounts)
              .values(accountUpdates)
              .onConflictDoUpdate({
                target: Accounts.id,
                set: {
                  bookBalance: sql`EXCLUDED.book_balance`,
                  updatedAt: transactionAt,
                },
              })
              .returning();
          } catch (error) {
            throwAccountPgError(error, accountUpdates, { layer: 'LIB' });
          }
        }

        const result: PostLedgerResult = {
          journalId: journal.id,
          transactionId,
          status: TransactionStatus.Successful,
          reference: payload.referenceNumber,
          postedAt: transactionAt,
        };

        if (idempotencyKeyId && idempotencyService) {
          await idempotencyService.markCompleted(
            tx,
            idempotencyKeyId,
            201,
            result,
          );
        }

        return result;
      };

      // if `db` is already a transaction client (`inTransaction` or has `rollback`), run directly; otherwise wrap in `.transaction()`...
      if ('rollback' in dbClient && typeof dbClient.rollback === 'function') {
        return await executeTransfer(db);
      }

      return await dbClient.transaction(async (tx) => executeTransfer(tx));
    } catch (error: unknown) {
      if (lockAcquired) {
        await redisService.delete?.(lockKey).catch(() => undefined);
      }

      if (error instanceof CoreException) {
        if (
          idempotencyKeyId &&
          idempotencyService &&
          error.code !== 'IDEMPOTENCY_CONFLICT' &&
          error.code !== 'IDEMPOTENCY_PAYLOAD_MISMATCH'
        ) {
          await idempotencyService.markFailed(
            idempotencyKeyId,
            error.httpStatus ?? 400,
            {
              code: error.code,
              message: error.message,
              details: error.details,
            },
            db,
          );
        }

        throw error;
      }

      const err = error as {
        code?: string;
        message?: string;
        details?: Record<string, unknown>;
        httpStatus?: HttpStatus;
        cause?: {
          code?: string;
          details?: Record<string, unknown>;
        };
      };

      const errorCode = err?.code || err?.cause?.code || 'TRANSFER_FAILED';
      const errorMessage = err?.message || 'unable to complete operation';
      const errorHttpStatus =
        err?.httpStatus || HttpStatus.INTERNAL_SERVER_ERROR;
      const errorDetails = err?.details || err?.cause?.details || undefined;

      if (idempotencyKeyId && idempotencyService) {
        await idempotencyService.markFailed(
          idempotencyKeyId,
          errorHttpStatus,
          {
            code: errorCode,
            message: errorMessage,
            details: errorDetails,
          },
          db,
        );
      }

      this.throwError({
        code: errorCode,
        message: errorMessage,
        httpStatus: errorHttpStatus,
        details: errorDetails,
      });
    }
  }

  private validateAndTransformPayload(payload: TransferPayload) {
    type LegRef =
      | { kind: 'accountId'; value: string }
      | { kind: 'accountNumber'; value: string }
      | { kind: 'glAccountId'; value: string }
      | { kind: 'glAccountCode'; value: string };

    // canonical key used to deduplicate legs before DB lookup...
    const toCanonicalKey = (ref: LegRef) => `${ref.kind}:${ref.value}`;

    type EffectivePayload = {
      creditAmounts: bigint[]; // this needs to get the total and validate that it balances with the CR/DR side...
      debitAmounts: bigint[]; // this needs to get the total and validate that it balances with the CR/DR side...
      legAmounts: Record<string, bigint>; // canonicalKey -> amountMinor for balance & uniqueness checks...
      creditAccountRefs: Map<string, LegRef>; // canonicalKey -> account ref on credit side...
      debitAccountRefs: Map<string, LegRef>; // canonicalKey -> account ref on debit side...
      creditGlRefs: Map<string, LegRef>; // canonicalKey -> GL ref on credit side...
      debitGlRefs: Map<string, LegRef>; // canonicalKey -> GL ref on debit side...
    };

    const customerAccounts =
      'customerAccounts' in payload ? payload.customerAccounts : [];
    const debits = 'debits' in payload ? payload.debits : [];
    const credits = 'credits' in payload ? payload.credits : [];
    const operationType =
      'operationType' in payload ? payload.operationType : null;

    // basic validations...
    const MAX_TRNX_ITEM_LIMIT = 100;
    const totalItems = customerAccounts.length + debits.length + credits.length;

    if (totalItems > MAX_TRNX_ITEM_LIMIT) {
      this.throwError({
        code: 'TRANSFER_ITEM_LIMIT_EXCEEDED',
        message: `payload items count (${totalItems}) exceeds maximum limit of ${MAX_TRNX_ITEM_LIMIT}`,
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { totalItems, maxLimit: MAX_TRNX_ITEM_LIMIT },
      });
    }

    if (
      !payload.referenceNumber ||
      payload.referenceNumber.trim().length > 100 ||
      containsSpecialChars(payload.referenceNumber)
    ) {
      this.throwError({
        code: 'INVALID_REFERENCE_NUMBER',
        message:
          'referenceNumber is required, must not contain special characters and must not exceed 100 characters',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { referenceNumber: payload.referenceNumber },
      });
    }

    const isGlCustomerTrnx = Boolean(customerAccounts.length);
    const isDebit = operationType === 'debit';
    const isCredit = operationType === 'credit';

    if (isGlCustomerTrnx && !isDebit && !isCredit) {
      this.throwError({
        code: 'INVALID_OPERATION_TYPE',
        message:
          'operationType must be either "debit" or "credit" when customerAccounts are provided',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: {
          operationType,
          customerAccountsCount: customerAccounts.length,
        },
      });
    }

    // validations...
    if (isGlCustomerTrnx) {
      // we can only have customer account with debit or with credits...
      if (customerAccounts.length && debits.length && credits.length) {
        this.throwError({
          code: 'INVALID_CUSTOMER_ACCOUNTS_PAYLOAD',
          message:
            'customer accounts cannot exist with both debits and credits payload',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: {
            customerAccountsCount: customerAccounts.length,
            debitsCount: debits.length,
            creditsCount: credits.length,
          },
        });
      }

      // if it is to credit the customer...
      if (isCredit) {
        if (!debits.length) {
          this.throwError({
            code: 'DEBITS_REQUIRED_FOR_CREDIT_OPERATION',
            message: 'debits payload is required for credit operation',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { operationType, debitsCount: debits.length },
          });
        }

        if (credits.length) {
          this.throwError({
            code: 'CREDITS_NOT_ALLOWED_FOR_CREDIT_OPERATION',
            message: 'credit payload is not required for credit operation',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { operationType, creditsCount: credits.length },
          });
        }
      }

      // if it is to debit the customer...
      if (isDebit) {
        if (!credits.length) {
          this.throwError({
            code: 'CREDITS_REQUIRED_FOR_DEBIT_OPERATION',
            message: 'credits payload is required for debit operation',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { operationType, creditsCount: credits.length },
          });
        }

        if (debits.length) {
          this.throwError({
            code: 'DEBITS_NOT_ALLOWED_FOR_DEBIT_OPERATION',
            message: 'debit payload is not required for debit operation',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { operationType, debitsCount: debits.length },
          });
        }
      }
    } else {
      if (!debits.length || !credits.length) {
        this.throwError({
          code: 'DEBITS_AND_CREDITS_REQUIRED',
          message: 'both debits and credits payloads are required',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { debitsCount: debits.length, creditsCount: credits.length },
        });
      }
    }

    const effectiveExtractedPayload: EffectivePayload = {
      creditAmounts: [],
      debitAmounts: [],
      legAmounts: {},
      creditAccountRefs: new Map(),
      debitAccountRefs: new Map(),
      creditGlRefs: new Map(),
      debitGlRefs: new Map(),
    };

    const checkDuplicateLeg = (
      canonicalKey: string,
      displayValue: string,
      type: 'gl' | 'account',
      payloadKey: 'credits' | 'debits' | 'customerAccounts',
    ) => {
      if (effectiveExtractedPayload.legAmounts[canonicalKey] !== undefined) {
        this.throwError({
          code: 'DUPLICATE_ACCOUNT_ID',
          message: `duplicate ${type} identifier: ${displayValue} in ${payloadKey} payload`,
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { id: displayValue, type, payloadKey },
        });
      }
    };

    const checkAmount = (
      amount: string,
      payloadKey: 'credits' | 'debits' | 'customerAccounts' | 'fee',
    ) => {
      if (!isNumber(amount) || Number(amount) <= 0) {
        this.throwError({
          code: 'INVALID_AMOUNT',
          message: `invalid amount: ${amount} in ${payloadKey} payload`,
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { amount, payloadKey },
        });
      }
    };

    const extractAccountRef = (
      item: TransactionPayload,
      payloadKey: 'credits' | 'debits' | 'customerAccounts',
    ): LegRef | null => {
      const accountId =
        'accountId' in item ? item.accountId?.trim() : undefined;
      const accountNumber =
        'accountNumber' in item ? item.accountNumber?.trim() : undefined;

      if (accountId && accountNumber) {
        this.throwError({
          code: 'AMBIGUOUS_ACCOUNT_IDENTIFIER',
          message: `specify either accountId or accountNumber, not both, in ${payloadKey} payload`,
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { payloadKey },
        });
      }

      if (accountId) return { kind: 'accountId', value: accountId };
      if (accountNumber) return { kind: 'accountNumber', value: accountNumber };
      return null;
    };

    const extractGlRef = (
      item: TransactionPayload,
      payloadKey: 'credits' | 'debits',
    ): LegRef | null => {
      const glAccountId =
        'glAccountId' in item ? item.glAccountId?.trim() : undefined;
      const glAccountCode =
        'glAccountCode' in item ? item.glAccountCode?.trim() : undefined;

      if (glAccountId && glAccountCode) {
        this.throwError({
          code: 'AMBIGUOUS_GL_IDENTIFIER',
          message: `specify either glAccountId or glAccountCode, not both, in ${payloadKey} payload`,
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { payloadKey },
        });
      }

      if (glAccountId) return { kind: 'glAccountId', value: glAccountId };
      if (glAccountCode) return { kind: 'glAccountCode', value: glAccountCode };
      return null;
    };

    // when in the customerAccounts section of the array....
    for (const curr of customerAccounts) {
      const amount = curr.amountMajor?.trim();
      const acctRef = extractAccountRef(curr, 'customerAccounts');

      if (!acctRef) {
        this.throwError({
          code: 'MISSING_ACCOUNT_ID',
          message:
            'missing accountId or accountNumber in customerAccounts payload',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { payloadKey: 'customerAccounts' },
        });
      }

      checkAmount(amount, 'customerAccounts');
      const key = toCanonicalKey(acctRef);
      checkDuplicateLeg(key, acctRef.value, 'account', 'customerAccounts');

      const amountMinor = this.calc.toMinor(amount);
      effectiveExtractedPayload.legAmounts[key] = amountMinor;

      if (isDebit) {
        effectiveExtractedPayload.debitAmounts.push(amountMinor);
        effectiveExtractedPayload.debitAccountRefs.set(key, acctRef);
      } else if (isCredit) {
        effectiveExtractedPayload.creditAmounts.push(amountMinor);
        effectiveExtractedPayload.creditAccountRefs.set(key, acctRef);
      }
    }

    // when in the debits section of the array....
    for (const curr of debits) {
      const amount = curr.amountMajor?.trim();
      const acctRef = extractAccountRef(curr, 'debits');
      const glRef = extractGlRef(curr, 'debits');

      checkAmount(amount, 'debits');
      const amountMinor = this.calc.toMinor(amount);
      effectiveExtractedPayload.debitAmounts.push(amountMinor);

      if (acctRef && glRef) {
        this.throwError({
          code: 'AMBIGUOUS_LEG_IDENTIFIER',
          message:
            'each debits item must specify an account or a GL identifier, not both',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { payloadKey: 'debits' },
        });
      }

      if (acctRef) {
        const key = toCanonicalKey(acctRef);
        checkDuplicateLeg(key, acctRef.value, 'account', 'debits');
        effectiveExtractedPayload.debitAccountRefs.set(key, acctRef);
        effectiveExtractedPayload.legAmounts[key] = amountMinor;
      } else if (glRef) {
        const key = toCanonicalKey(glRef);
        checkDuplicateLeg(key, glRef.value, 'gl', 'debits');
        effectiveExtractedPayload.debitGlRefs.set(key, glRef);
        effectiveExtractedPayload.legAmounts[key] = amountMinor;
      } else {
        this.throwError({
          code: 'MISSING_ACCOUNT_OR_GL_ID',
          message:
            'each debits item must specify accountId/accountNumber or glAccountId/glAccountCode',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { payloadKey: 'debits' },
        });
      }
    }

    // when in the credits section of the array....
    for (const curr of credits) {
      const amount = curr.amountMajor?.trim();
      const acctRef = extractAccountRef(curr, 'credits');
      const glRef = extractGlRef(curr, 'credits');

      checkAmount(amount, 'credits');
      const amountMinor = this.calc.toMinor(amount);
      effectiveExtractedPayload.creditAmounts.push(amountMinor);

      if (acctRef && glRef) {
        this.throwError({
          code: 'AMBIGUOUS_LEG_IDENTIFIER',
          message:
            'each credits item must specify an account or a GL identifier, not both',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { payloadKey: 'credits' },
        });
      }

      if (acctRef) {
        const key = toCanonicalKey(acctRef);
        checkDuplicateLeg(key, acctRef.value, 'account', 'credits');
        effectiveExtractedPayload.creditAccountRefs.set(key, acctRef);
        effectiveExtractedPayload.legAmounts[key] = amountMinor;
      } else if (glRef) {
        const key = toCanonicalKey(glRef);
        checkDuplicateLeg(key, glRef.value, 'gl', 'credits');
        effectiveExtractedPayload.creditGlRefs.set(key, glRef);
        effectiveExtractedPayload.legAmounts[key] = amountMinor;
      } else {
        this.throwError({
          code: 'MISSING_ACCOUNT_OR_GL_ID',
          message:
            'each credits item must specify accountId/accountNumber or glAccountId/glAccountCode',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { payloadKey: 'credits' },
        });
      }
    }

    const debitTotalMinor = this.calc.addMany(
      ...effectiveExtractedPayload.debitAmounts,
    );
    const creditTotalMinor = this.calc.addMany(
      ...effectiveExtractedPayload.creditAmounts,
    );

    if (!this.calc.isEqual(creditTotalMinor, debitTotalMinor)) {
      this.throwError({
        code: 'TRANSFER_UNBALANCED',
        message: `total debits (${this.calc.toMajorStr(debitTotalMinor, this.DP)}) must equal total credits (${this.calc.toMajorStr(creditTotalMinor, this.DP)})`,
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { debitTotalMinor, creditTotalMinor },
      });
    }

    const feeAmountMajor = payload.fee?.amountMajor
      ? payload.fee.amountMajor.trim()
      : '0';

    const feeAmountMinor = this.calc.toMinor(feeAmountMajor);
    let feeGlRef: LegRef | null = null;

    if (payload.fee) {
      checkAmount(feeAmountMajor, 'fee');

      const rawFeeGlId =
        'glId' in payload.fee ? payload.fee.glId?.trim() : undefined;
      const rawFeeGlCode =
        'glCode' in payload.fee ? payload.fee.glCode?.trim() : undefined;

      if (rawFeeGlId && rawFeeGlCode) {
        this.throwError({
          code: 'AMBIGUOUS_FEE_GL_IDENTIFIER',
          message: 'specify either fee.glId or fee.glCode, not both',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { fee: payload.fee },
        });
      }

      if (rawFeeGlId) {
        feeGlRef = { kind: 'glAccountId', value: rawFeeGlId };
      } else if (rawFeeGlCode) {
        feeGlRef = { kind: 'glAccountCode', value: rawFeeGlCode };
      } else {
        this.throwError({
          code: 'INVALID_FEE_GL_ID',
          message: 'invalid fee GL identifier',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { fee: payload.fee },
        });
      }

      // include fee GL so it gets resolved, locked & validated in fetchedGls...
      effectiveExtractedPayload.creditGlRefs.set(
        toCanonicalKey(feeGlRef),
        feeGlRef,
      );
    }

    if (
      payload.transactionDate &&
      !moment(payload.transactionDate, DATE_FORMAT, true).isValid()
    ) {
      this.throwError({
        code: 'INVALID_TRANSACTION_DATE_FORMAT',
        message: `invalid transaction date format, expected ${DATE_FORMAT}; received ${payload.transactionDate}`,
        httpStatus: HttpStatus.BAD_REQUEST,
        details: {
          transactionDate: payload.transactionDate,
          expectedFormat: DATE_FORMAT,
        },
      });
    }

    const transactionAt = payload.transactionDate
      ? new Date(payload.transactionDate)
      : new Date();

    // collect all account & GL identifiers across debit and credit legs...
    const allAccountRefs = new Map<string, LegRef>([
      ...effectiveExtractedPayload.debitAccountRefs,
      ...effectiveExtractedPayload.creditAccountRefs,
    ]);
    const allGlRefs = new Map<string, LegRef>([
      ...effectiveExtractedPayload.debitGlRefs,
      ...effectiveExtractedPayload.creditGlRefs,
    ]);

    const accountIdsToQuery = Array.from(
      new Set(
        Array.from(allAccountRefs.values())
          .filter((r) => r.kind === 'accountId')
          .map((r) => r.value),
      ),
    ).sort();
    const accountNumbersToQuery = Array.from(
      new Set(
        Array.from(allAccountRefs.values())
          .filter((r) => r.kind === 'accountNumber')
          .map((r) => r.value),
      ),
    ).sort();

    const glIdsToQuery = Array.from(
      new Set(
        Array.from(allGlRefs.values())
          .filter((r) => r.kind === 'glAccountId')
          .map((r) => r.value),
      ),
    ).sort();
    const glCodesToQuery = Array.from(
      new Set(
        Array.from(allGlRefs.values())
          .filter((r) => r.kind === 'glAccountCode')
          .map((r) => r.value),
      ),
    ).sort();

    return {
      MAX_TRNX_ITEM_LIMIT,
      effectiveExtractedPayload,
      feeAmountMajor,
      feeAmountMinor,
      feeGlRef,
      transactionAt,
      allAccountRefs,
      allGlRefs,
      accountIdsToQuery,
      accountNumbersToQuery,
      glIdsToQuery,
      glCodesToQuery,
      toCanonicalKey,
    };
  }
}
