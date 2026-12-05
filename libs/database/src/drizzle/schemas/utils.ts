// utils.ts
import { pgEnum } from 'drizzle-orm/pg-core';

import {
  AccountProductType,
  ChargeCalculationType,
  ChargeTime,
  CustomerTier,
  CustomerType,
  InterestRateType,
  LoanRepaymentFrequency,
  MoratoriumType,
  RepaymentProcessingStrategy,
  Resources,
} from '@libs/database/drizzle/enums';
import { RolePermissions } from '@libs/database/drizzle/types';

export enum Currency {
  Ngn = 'ngn',
  Usd = 'usd',
}

export const dbCurrencyEnum = pgEnum(
  'currency_type',
  Object.values(Currency) as [string, ...string[]],
);

export const accountTypeEnum = pgEnum(
  'account_type',
  Object.values(AccountProductType) as [string, ...string[]],
);

// loan enums...
export const repaymentFrequencyEnum = pgEnum(
  'repayment_frequency',
  Object.values(LoanRepaymentFrequency) as [string, ...string[]],
);

export const interestRateTypeEnum = pgEnum(
  'interest_rate_type',
  Object.values(InterestRateType) as [string, ...string[]],
);

export const moratoriumTypeEnum = pgEnum(
  'moratorium_type',
  Object.values(MoratoriumType) as [string, ...string[]],
);

export const chargeCalculationTypeEnum = pgEnum(
  'charge_type',
  Object.values(ChargeCalculationType) as [string, ...string[]],
);

export const chargeTimeEnum = pgEnum(
  'charge_time',
  Object.values(ChargeTime) as [string, ...string[]],
);

export const repaymentProcessingStrategyEnum = pgEnum(
  'repayment_processing_strategy',
  Object.values(RepaymentProcessingStrategy) as [string, ...string[]],
);

export const customerTierEnum = pgEnum(
  'customer_tier',
  Object.values(CustomerTier) as [string, ...string[]],
);

export const customerTypeEnum = pgEnum(
  'customer_type',
  Object.values(CustomerType) as [string, ...string[]],
);

// portal role permission default...
export const DEFAULT_PERMISSION = {
  [Resources.Customer]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    approve: false,
  },
  [Resources.Kyc]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    approve: false,
  },
  [Resources.Product]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    approve: false,
  },
  [Resources.Account]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    approve: false,
  },
  [Resources.Transaction]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    approve: false,
  },
  [Resources.Lien]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    approve: false,
  },
  [Resources.Loan]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    disburse: false,
    repay: false,
    approve: false,
  },
  [Resources.Ledger]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    approve: false,
  },
  [Resources.Office]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
  },
  [Resources.Team]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    approve: false,
  },
  [Resources.Role]: {
    view: false,
    create: false,
    edit: false,
    deactivate: false,
    approve: false,
  },
  [Resources.Api]: {
    view: false,
    create: false,
    deactivate: false,
    edit: false,
    approve: false,
  },
  [Resources.Configuration]: {
    view: false,
    create: false,
    deactivate: false,
    edit: false,
    approve: false,
  },
} satisfies RolePermissions;
