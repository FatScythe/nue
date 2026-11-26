import {
  bigint,
  boolean,
  decimal,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  AccountProductStatus,
  AccountProductType,
  AccountTenorUnit,
  ChargeCalculationType,
  ChargeTime,
  InterestRateType,
  LoanRepaymentFrequency,
  MoratoriumType,
  RepaymentProcessingStrategy,
  ShariaContractType,
} from '../enums';
import { Businesses } from './business';
import { GeneralLedgers } from './general_ledger';
import { Users } from './user';
import {
  accountTypeEnum,
  chargeCalculationTypeEnum,
  chargeTimeEnum,
  Currency,
  dbCurrencyEnum,
  interestRateTypeEnum,
  moratoriumTypeEnum,
  repaymentFrequencyEnum,
  repaymentProcessingStrategyEnum,
} from './utils';

export const shariaContractTypeEnum = pgEnum(
  'sharia_contract_type',
  Object.values(ShariaContractType) as [string, ...string[]],
);

export const productStatusEnum = pgEnum(
  'product_status',
  Object.values(AccountProductStatus) as [string, ...string[]],
);

export const tenorUnitEnum = pgEnum(
  'tenor_unit',
  Object.values(AccountTenorUnit) as [string, ...string[]],
);

export const AccountProducts = pgTable(
  'account_products',
  {
    id: varchar('id', { length: 36 }).primaryKey(), // uuidv7()...
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => Businesses.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    description: text('description'),
    type: accountTypeEnum('type').$type<AccountProductType>().notNull(),
    status: productStatusEnum('status')
      .$type<AccountProductStatus>()
      .default(AccountProductStatus.PendingApproval)
      .notNull(),

    overridableFields: text('overridable_fields')
      .array()
      .default(['*'])
      .notNull(),

    isShariaCompliant: boolean('is_sharia_compliant').default(false).notNull(),
    shariaContractType: shariaContractTypeEnum('sharia_contract_type'),

    supportedCurrencies: dbCurrencyEnum('supported_currencies')
      .array()
      .notNull()
      .default([Currency.Ngn]),

    // deposit & balance contraints...
    minBalance: bigint('min_balance', { mode: 'bigint' }).default(0n).notNull(),
    minInitialDeposit: bigint('min_initial_deposit', { mode: 'bigint' })
      .default(0n)
      .notNull(),
    minAmount: bigint('min_amount', { mode: 'bigint' }),
    maxAmount: bigint('max_amount', { mode: 'bigint' }),

    // rates & ratios...
    defaultRate: numeric('default_rate', { precision: 5, scale: 2 })
      .default('0.00')
      .notNull(), // conventional interest rate || Murabaha profit margin...
    customerProfitShareRatio: numeric('customer_profit_share_ratio', {
      precision: 5,
      scale: 2,
    }), // for mudarabah / musharakah deposit & financing...
    bankProfitShareRatio: numeric('bank_profit_share_ratio', {
      precision: 5,
      scale: 2,
    }),

    // tenor config...
    minTenor: integer('min_tenor'),
    maxTenor: integer('max_tenor'),
    tenorUnit: tenorUnitEnum('tenor_unit')
      .$type<AccountTenorUnit>()
      .default(AccountTenorUnit.Months),

    // overdraft...
    allowOverdraft: boolean('allow_overdraft').default(false).notNull(),
    overdraftLimit: bigint('overdraft_limit', { mode: 'bigint' })
      .default(0n)
      .notNull(),
    overdraftRate: numeric('overdraft_rate', { precision: 5, scale: 2 })
      .default('0.00')
      .notNull(),

    // fees & penalties...
    adminFee: bigint('admin_fee', { mode: 'bigint' }).default(0n).notNull(),
    lateFeeAmount: bigint('late_fee_amount', { mode: 'bigint' })
      .default(0n)
      .notNull(),
    earlyLiquidationPenaltyRate: numeric('early_liquidation_penalty_rate', {
      precision: 5,
      scale: 2,
    })
      .default('0.00')
      .notNull(),

    // loan info...
    chargeCalculationType: chargeCalculationTypeEnum('charge_calculation_type')
      .$type<ChargeCalculationType>()
      .default(ChargeCalculationType.Fixed),
    chargeTime: chargeTimeEnum('charge_time')
      .$type<ChargeTime>()
      .default(ChargeTime.Upfront),
    chargeValue: decimal('charge_value', { precision: 12, scale: 4 }),
    repaymentFrequency: repaymentFrequencyEnum(
      'repayment_frequency',
    ).$type<LoanRepaymentFrequency | null>(),
    repaymentProcessingStrategy: repaymentProcessingStrategyEnum(
      'repayment_processing_strategy',
    ).$type<RepaymentProcessingStrategy | null>(),
    interestRateType: interestRateTypeEnum(
      'interest_rate_type',
    ).$type<InterestRateType | null>(),
    moratoriumPeriod: integer('moratorium_period').default(0),
    moratoriumType: moratoriumTypeEnum('moratorium_type')
      .$type<MoratoriumType>()
      .default(MoratoriumType.None),

    // General Ledger (GL) Accounting Mappings
    controlGlAccountId: varchar('control_gl_account_id', {
      length: 36,
    }).references(() => GeneralLedgers.id, { onDelete: 'restrict' }), // asset / liability GL
    incomeGlAccountId: varchar('income_gl_account_id', {
      length: 36,
    }).references(() => GeneralLedgers.id, { onDelete: 'restrict' }), // interest / profit income...
    expenseGlAccountId: varchar('expense_gl_account_id', {
      length: 36,
    }).references(() => GeneralLedgers.id, { onDelete: 'restrict' }), // interest / profit expense...
    feeIncomeGlAccountId: varchar('fee_income_gl_account_id', {
      length: 36,
    }).references(() => GeneralLedgers.id, { onDelete: 'restrict' }),
    charityGlAccountId: varchar('charity_gl_account_id', {
      length: 36,
    }).references(() => GeneralLedgers.id, { onDelete: 'restrict' }), // late fee donation destination for Sharia products...

    metadata: jsonb('metadata').default({}).notNull(),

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
    tenantIdx: index('idx_account_products_tenant').on(table.tenantId),
    tenantCodeUnique: unique('uq_account_products_tenant_code').on(
      table.tenantId,
      table.code,
    ),
  }),
);
