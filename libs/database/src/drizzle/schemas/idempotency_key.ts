import {
  char,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { IdempotencyKeyStatus } from '../enums';
import { Businesses } from './business';
import { Users } from './user';

export const idempotencyStatusEnum = pgEnum(
  'idempotency_status',
  Object.values(IdempotencyKeyStatus) as [string, ...string[]],
);

export const IdempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => Businesses.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => Users.id, { onDelete: 'restrict' }),
    key: varchar('key', { length: 128 }).notNull(),
    requestPath: varchar('request_path', { length: 128 }).notNull(),
    requestHash: char('request_hash', { length: 64 }).notNull(),
    status: idempotencyStatusEnum('status')
      .$type<IdempotencyKeyStatus>()
      .notNull(),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('idempotency_keys_tenant_user_path_key_idx').on(
      table.tenantId,
      table.userId,
      table.requestPath,
      table.key,
    ),
    index('idempotency_keys_tenant_expires_at_idx').on(
      table.tenantId,
      table.expiresAt,
    ),
  ],
);
