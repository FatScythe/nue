import { isNull } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { CustomerTier, CustomerType } from '../enums';
import { Businesses } from './business';
import { Users } from './user';
import { customerTierEnum, customerTypeEnum } from './utils';

export type KycStepInputType = 'string' | 'date' | 'object' | 'url';

export interface KycStepConfig {
  code: string; // e.g., 'phone_otp', 'nin', 'bvn', 'utility_bill', 'cac'
  label: string;
  required: boolean;
  order: number;
  inputType: KycStepInputType;
}

export const KycTiers = pgTable(
  'tenant_kyc_tiers',
  {
    id: varchar('id', { length: 36 }).primaryKey(), // uuidv7()...
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => Businesses.id, { onDelete: 'restrict' }),

    tier: customerTierEnum('tier').$type<CustomerTier>().notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),

    customerType: customerTypeEnum('customer_type').$type<CustomerType>(),

    steps: jsonb('steps').$type<KycStepConfig[]>().default([]).notNull(),
    requiredDocuments: jsonb('required_documents')
      .$type<string[]>()
      .default([])
      .notNull(),

    singleTransactionLimit: bigint('single_transaction_limit', {
      mode: 'bigint',
    }),
    dailyTransactionLimit: bigint('daily_transaction_limit', {
      mode: 'bigint',
    }),
    monthlyTransactionLimit: bigint('monthly_transaction_limit', {
      mode: 'bigint',
    }),
    maxBalanceLimit: bigint('max_balance_limit', { mode: 'bigint' }),

    isActive: boolean('is_active').default(true).notNull(),
    createdBy: varchar('created_by', { length: 36 })
      .references(() => Users.id, { onDelete: 'restrict' })
      .notNull(),
    approvedBy: varchar('approved_by', { length: 36 }).references(
      () => Users.id,
      { onDelete: 'restrict' },
    ),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    tenantTierTypeUniqueIdx: uniqueIndex(
      'idx_tenant_kyc_tiers_tenant_tier_type_unique',
    )
      .on(table.tenantId, table.tier, table.customerType)
      .where(isNull(table.deletedAt)),
    tenantActiveIdx: index('idx_tenant_kyc_tiers_tenant_active').on(
      table.tenantId,
      table.isActive,
      table.deletedAt,
    ),
  }),
);
