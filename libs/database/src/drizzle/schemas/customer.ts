import {
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  CustomerGender,
  CustomerStatus,
  CustomerTier,
  CustomerType,
} from '@libs/database/drizzle/enums';
import { CustomerLoopEntries } from '@libs/database/drizzle/types';

import { Businesses } from './business';
import { Offices } from './office';
import { Users } from './user';
import { customerTierEnum, customerTypeEnum } from './utils';

// customers idx && contraints...
export const IDX_UNIQUE_CUSTOMERS_EMAIL_TENANT =
  'idx_customers_tenant_email_unique';
export const IDX_UNIQUE_CUSTOMERS_EXTERNALID_TENANT =
  'idx_customers_tenant_external_id_unique';

export const IDX_CUSTOMERS_STATUS_TENANT = 'idx_customers_tenant_status';
export const IDX_CUSTOMERS_OFFICE_TENANT = 'idx_customers_tenant_office';

export const customerStatusEnum = pgEnum(
  'customer_status',
  Object.values(CustomerStatus) as [string, ...string[]],
);

export const customerGenderEnum = pgEnum(
  'customer_gender',
  Object.values(CustomerGender) as [string, ...string[]],
);

export const Customers = pgTable(
  'customers',
  {
    id: varchar('id', { length: 36 }).primaryKey(), // uuidv7()
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => Businesses.id, { onDelete: 'restrict' }),
    officeId: integer('office_id')
      .references(() => Offices.id, { onDelete: 'restrict' })
      .notNull(),
    externalId: varchar('external_id', { length: 255 }), // Handled via tenant-scoped unique index
    status: customerStatusEnum('status')
      .$type<CustomerStatus>()
      .notNull()
      .default(CustomerStatus.PendingApproval),
    tier: customerTierEnum('tier')
      .$type<CustomerTier>()
      .notNull()
      .default(CustomerTier.TierZero),
    type: customerTypeEnum('type').$type<CustomerType>().notNull(),
    gender: customerGenderEnum('gender')
      .$type<CustomerGender>()
      .default(CustomerGender.Nil)
      .notNull(),
    firstName: text('first_name'),
    lastName: text('last_name'),
    middleName: text('middle_name'),
    dateOfBirth: date('date_of_birth', { mode: 'string' }),
    emailAddress: text('email_address').notNull(),
    businessName: text('business_name'),
    dateOfIncorporation: date('date_of_incorporation', { mode: 'string' }),
    phoneNumber: varchar('phone_number', { length: 40 }).notNull(),
    street: text('street').notNull(),
    city: text('city').notNull(),
    state: text('state').notNull(),
    country: text('country').notNull(),
    documents: jsonb('documents')
      .$type<
        {
          type: string;
          url: string;
          uploadedAt: string;
        }[]
      >()
      .default([]),
    createdBy: varchar('created_by', { length: 36 })
      .references(() => Users.id, { onDelete: 'restrict' })
      .notNull(), // id of the user or api
    approvedBy: varchar('approved_by', { length: 36 }).references(
      () => Users.id,
      {
        onDelete: 'restrict',
      },
    ), // id of the user or api
    metadata: jsonb('metadata')
      .$type<CustomerLoopEntries>()
      .default({})
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // enforces uniqueness within the tenant scope...
    tenantExternalIdUniqueIdx: uniqueIndex(
      IDX_UNIQUE_CUSTOMERS_EXTERNALID_TENANT,
    ).on(table.tenantId, table.externalId),
    tenantEmailUniqueIdx: uniqueIndex(IDX_UNIQUE_CUSTOMERS_EMAIL_TENANT).on(
      table.tenantId,
      table.emailAddress,
    ),
    tenantOfficeIdx: index(IDX_CUSTOMERS_OFFICE_TENANT).on(
      table.tenantId,
      table.officeId,
    ),
    tenantStatusIdx: index(IDX_CUSTOMERS_STATUS_TENANT).on(
      table.tenantId,
      table.status,
    ),
  }),
);
