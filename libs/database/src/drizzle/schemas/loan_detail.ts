import {
  bigint,
  decimal,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  ChargeCalculationType,
  ChargeTime,
  InterestRateType,
  LoanRepaymentFrequency,
  LoanStatus,
  MoratoriumType,
  RepaymentProcessingStrategy,
} from '@libs/database/drizzle/enums';

import { AccountOverrideEntry } from '../types';
import { Accounts } from './account';
import { Businesses } from './business';
import { GeneralLedgers } from './general_ledger';
import {
  chargeCalculationTypeEnum,
  chargeTimeEnum,
  interestRateTypeEnum,
  moratoriumTypeEnum,
  repaymentFrequencyEnum,
  repaymentProcessingStrategyEnum,
} from './utils';

export const loanStatusEnum = pgEnum(
  'loan_status',
  Object.values(LoanStatus) as [string, ...string[]],
);

export const LoanDetails = pgTable(
  'loan_details',
  {
    accountId: varchar('account_id', { length: 36 })
      .primaryKey()
      .references(() => Accounts.id, { onDelete: 'restrict' }),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => Businesses.id, { onDelete: 'restrict' }),
    disbursementAccountId: varchar('disbursement_account_id', {
      length: 36,
    }).references(() => Accounts.id, { onDelete: 'restrict' }),
    repaymentAccountId: varchar('repayment_account_id', {
      length: 36,
    }).references(() => Accounts.id, { onDelete: 'restrict' }),
    principalAmount: bigint('principal_amount', { mode: 'bigint' }).notNull(),
    outstandingBalance: bigint('outstanding_balance', {
      mode: 'bigint',
    }).notNull(),
    // for when the account product field(s) wants to overriden for a specific account...
    overrides: jsonb('overrides')
      .$type<AccountOverrideEntry[]>()
      .default([])
      .notNull(),
    tenor: integer('tenor'), // tenor count based on repayment freq...
    repaymentFrequency: repaymentFrequencyEnum(
      'repayment_frequency',
    ).$type<LoanRepaymentFrequency | null>(),
    interestRate: numeric('interest_rate', { precision: 5, scale: 2 }).default(
      '0.00',
    ),
    interestRateType: interestRateTypeEnum(
      'interest_rate_type',
    ).$type<InterestRateType | null>(),
    status: loanStatusEnum('status')
      .default(LoanStatus.Active)
      .$type<LoanStatus>()
      .notNull(),
    chargeCalculationType: chargeCalculationTypeEnum(
      'charge_calculation_type',
    ).$type<ChargeCalculationType | null>(),
    chargeTime: chargeTimeEnum('charge_time').$type<ChargeTime | null>(),
    chargeValue: decimal('charge_value', { precision: 12, scale: 4 }),
    moratoriumType: moratoriumTypeEnum(
      'moratorium_type',
    ).$type<MoratoriumType | null>(),
    moratoriumPeriod: integer('moratorium_period'),
    repaymentProcessingStrategy: repaymentProcessingStrategyEnum(
      'repayment_processing_strategy',
    ).$type<RepaymentProcessingStrategy | null>(),
    repaymentStartDate: timestamp('repayment_start_date', {
      withTimezone: true,
    }).notNull(),
    disbursedAt: timestamp('disbursed_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    approvalNote: text('approval_note'),
    declineReason: text('decline_reason'),
    incomeGlAccountId: varchar('income_gl_account_id', {
      length: 36,
    }).references(() => GeneralLedgers.id, { onDelete: 'restrict' }), // interest / profit income GL...
    feeIncomeGlAccountId: varchar('fee_income_gl_account_id', {
      length: 36,
    }).references(() => GeneralLedgers.id, { onDelete: 'restrict' }), // processing / admin fee GL...
    expenseGlAccountId: varchar('expense_gl_account_id', {
      length: 36,
    }).references(() => GeneralLedgers.id, { onDelete: 'restrict' }), // provisioning / write-off GL...
    charityGlAccountId: varchar('charity_gl_account_id', {
      length: 36,
    }).references(() => GeneralLedgers.id, { onDelete: 'restrict' }), // late fee donation destination for Sharia compliant account...
  },
  (table) => ({
    tenantIdx: index('idx_loan_details_tenant').on(table.tenantId),
  }),
);
