import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  primaryKey,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { Businesses } from './business';
import { Offices } from './office';
import { Users } from './user';

// user-offices idx && constraints...
export const IDX_UO_UNIQUE_USER_OFFICES =
  'idx_user_offices_tenant_user_office_active';
export const IDX_UO_USER_TENANT = 'idx_user_offices_tenant_user';
export const IDX_UO_OFFICE_TENANT = 'idx_user_offices_tenant_office';

export const UserOffices = pgTable(
  'user_offices',
  {
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => Businesses.id, { onDelete: 'restrict' }),
    userId: varchar('user_id', { length: 36 })
      .references(() => Users.id, { onDelete: 'restrict' })
      .notNull(), // id of the user or api
    officeId: integer('office_id')
      .notNull()
      .references(() => Offices.id, { onDelete: 'restrict' }),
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
    // composite pk...
    pk: primaryKey({
      columns: [table.tenantId, table.userId, table.officeId],
    }),
    // prevents duplicate active assignment of the same office to the same user within a tenant
    userOfficeUniqueIdx: uniqueIndex(IDX_UO_UNIQUE_USER_OFFICES)
      .on(table.tenantId, table.userId, table.officeId)
      .where(sql`${table.deletedAt} IS NULL`),
    tenantUserIdx: index(IDX_UO_USER_TENANT).on(table.tenantId, table.userId),
    tenantOfficeIdx: index(IDX_UO_OFFICE_TENANT).on(
      table.tenantId,
      table.officeId,
    ),
  }),
);
