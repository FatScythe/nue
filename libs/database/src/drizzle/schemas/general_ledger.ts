import { sql } from 'drizzle-orm';
import {
  AnyPgColumn,
  bigint,
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  GlCategory,
  GlNormalBalance,
  GlStatus,
} from '@libs/database/drizzle/enums';

import { Businesses } from './business';
import { Users } from './user';

export const IDX_GL_UNIQUE_TENANT_CODE = 'idx_gl_tenant_code_unique';

export const glCategoryEnum = pgEnum(
  'gl_category',
  Object.values(GlCategory) as [string, ...string[]],
);

export const glStatusEnum = pgEnum(
  'gl_status',
  Object.values(GlStatus) as [string, ...string[]],
);

export const normalBalanceEnum = pgEnum(
  'normal_balance',
  Object.values(GlNormalBalance) as [string, ...string[]],
);

export const GeneralLedgers = pgTable(
  'general_ledgers',
  {
    id: varchar('id', { length: 36 }).primaryKey(), // uuidv7()...
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => Businesses.id, { onDelete: 'restrict' }),

    code: text('code').notNull(), // e.g., "1010" for "Cash"
    name: text('name').notNull(),
    category: glCategoryEnum('category').$type<GlCategory>().notNull(),
    status: glStatusEnum('status').$type<GlStatus>().default(GlStatus.Active),
    normalBalance: normalBalanceEnum('normal_balance')
      .$type<GlNormalBalance>()
      .notNull(),
    credit: bigint('credit', { mode: 'bigint' })
      .default(sql`0`)
      .notNull(),
    debit: bigint('debit', { mode: 'bigint' })
      .default(sql`0`)
      .notNull(),

    // self-referencing FK for account hierarchy (e.g., Sub-GL -> Parent GL)
    parentId: varchar('parent_id', { length: 36 }).references(
      (): AnyPgColumn => GeneralLedgers.id,
      { onDelete: 'restrict' },
    ),

    allowDirectBooking: boolean('allow_direct_booking').default(true).notNull(),

    createdBy: varchar('created_by', { length: 36 })
      .references(() => Users.id, { onDelete: 'restrict' })
      .notNull(), // id of the user or api...
    approvedBy: varchar('approved_by', { length: 36 }).references(
      () => Users.id,
      { onDelete: 'restrict' },
    ), // id of the user or api...

    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // enforces unique GL codes per tenant...
    tenantCodeUniqueIdx: uniqueIndex(IDX_GL_UNIQUE_TENANT_CODE).on(
      table.tenantId,
      table.code,
    ),
    tenantCategoryIdx: index('idx_gl_tenant_category').on(
      table.tenantId,
      table.category,
    ),
  }),
);
