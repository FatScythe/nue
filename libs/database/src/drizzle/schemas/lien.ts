import {
  bigint,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { LienStatus } from '@libs/database/drizzle/enums';

import { Accounts, Businesses, Users } from '.';

export const lienStatusEnum = pgEnum(
  'lien_status',
  Object.values(LienStatus) as [string, ...string[]],
);

export const IDX_UNIQUE_TENANT_REFERENCE = 'idx_liens_tenant_reference_unique';

export const Liens = pgTable(
  'liens',
  {
    id: varchar('id', { length: 36 }).primaryKey(), // uuidv7()...
    accountId: varchar('account_id', { length: 36 })
      .notNull()
      .references(() => Accounts.id, { onDelete: 'restrict' }),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => Businesses.id, { onDelete: 'restrict' }),

    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    reason: text('reason'),
    reference: text('reference'), // Handled via tenant unique index
    status: lienStatusEnum('status')
      .$type<LienStatus>()
      .default(LienStatus.Active)
      .notNull(),

    expiresAt: timestamp('expires_at', { withTimezone: true }), // optional hold release date...

    createdBy: varchar('created_by', { length: 36 })
      .references(() => Users.id, { onDelete: 'restrict' })
      .notNull(), // id of the user or api
    approvedBy: varchar('approved_by', { length: 36 }).references(
      () => Users.id,
      {
        onDelete: 'restrict',
      },
    ), // id of the user or api
    releasedBy: varchar('released_by', { length: 36 }).references(
      () => Users.id,
      {
        onDelete: 'restrict',
      },
    ), // id of the user or api
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // enforces unique reference per tenant...
    tenantReferenceUniqueIdx: uniqueIndex(IDX_UNIQUE_TENANT_REFERENCE).on(
      table.tenantId,
      table.reference,
    ),
    tenantAccountIdx: index('idx_liens_tenant_account').on(
      table.tenantId,
      table.accountId,
    ),
    tenantStatusIdx: index('idx_liens_tenant_status').on(
      table.tenantId,
      table.status,
    ),
  }),
);
