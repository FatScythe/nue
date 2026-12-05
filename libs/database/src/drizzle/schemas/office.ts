import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { Businesses } from './business';
import { Users } from './user';

// offices idx && contraints...
export const IDX_SINGLE_HQ_OFFICES_TENANT = 'idx_offices_tenant_single_hq';
export const IDX_UNIQUE_OFFICE_CODE = 'idx_offices_tenant_code_unique';

export const Offices = pgTable(
  'offices',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => Businesses.id, { onDelete: 'restrict' }),
    name: text('name').notNull(), // e.g., "Lagos Main Branch" or "Virtual Operations"
    code: text('code').notNull(), // e.g., "HQ-01"
    isHeadOffice: boolean('is_head_office').default(false),
    parentId: integer('parent_id'),
    dateOfIncorporation: date('date_of_incorporation', { mode: 'string' }),
    phoneNumber: text('phone_number').notNull(),
    addressLine1: text('address_line1').notNull(),
    addressLine2: text('address_line2'),
    createdBy: varchar('created_by', { length: 36 })
      .references(() => Users.id, { onDelete: 'restrict' })
      .notNull(), // id of the user or api
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // enforces that office code is unique per tenant (e.g. tenant a can't have two "hq-01" codes)...
    tenantCodeUniqueIdx: uniqueIndex(IDX_UNIQUE_OFFICE_CODE).on(
      table.tenantId,
      table.code,
    ),
    // only one top-level head office (is_head_office = true AND parent_id IS NULL) allowed per tenant...
    tenantSingleHeadOfficeIdx: uniqueIndex(IDX_SINGLE_HQ_OFFICES_TENANT)
      .on(table.tenantId)
      .where(
        sql`${table.isHeadOffice} = true AND ${table.parentId} IS NULL AND ${table.deletedAt} IS NULL`,
      ),
    tenantIdx: index('idx_offices_tenant').on(table.tenantId),
  }),
);
