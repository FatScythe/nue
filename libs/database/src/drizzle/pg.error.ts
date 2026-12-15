import { HttpStatus } from '@nestjs/common';

import { CoreException } from '@libs/common';

import { DbErrorPayload } from './types';

interface PgErrorLike {
  code?: string;
  constraint?: string;
  detail?: string;
  column?: string;
  cause?: PgErrorLike;
}

export function extractPgError(error: unknown): {
  pgCode?: string;
  pgConstraint?: string;
  pgDetail?: string;
  pgColumn?: string;
} {
  const err = error as PgErrorLike | undefined;

  return {
    pgCode: err?.code ?? err?.cause?.code,
    pgConstraint: err?.constraint ?? err?.cause?.constraint,
    pgDetail: err?.detail ?? err?.cause?.detail,
    pgColumn: err?.column ?? err?.cause?.column,
  };
}

export enum PgErrorCode {
  UniqueViolation = '23505',
  ForeignKeyViolation = '23503',
  NotNullViolation = '23502',
  CheckViolation = '23514',
  SerializationFailure = '40001',
  DeadlockDetected = '40P01',
  InvalidTextRepresentation = '22P02',
}

export function throwPgError(
  error: unknown,
  options: {
    entity: string; // e.g. 'account', 'account product', 'customer'....
    module: string; // e.g. 'ACCOUNT', 'CUSTOMER'...
    layer?: 'REPOSITORY' | 'LIB' | 'SERVICE';
    payload?: DbErrorPayload;
    constraints?: Record<string, string>; // constraint_name -> custom message
    checks?: Record<string, string>; // check_name -> custom message
  },
): never {
  if (error instanceof CoreException) {
    throw error;
  }

  const {
    entity,
    module,
    layer = 'LIB',
    payload,
    constraints = {},
    checks = {},
  } = options;
  const { pgCode, pgConstraint, pgColumn } = extractPgError(error);
  const isBatch = Array.isArray(payload);

  if (pgCode === PgErrorCode.UniqueViolation) {
    const customMessage = pgConstraint ? constraints[pgConstraint] : undefined;

    throw new CoreException({
      message:
        customMessage ??
        (isBatch
          ? `One or more ${entity} records already exist`
          : `${entity} already exists`),
      code: `DUPLICATE_${entity.toUpperCase().replace(/\s+/g, '_')}`,
      httpStatus: HttpStatus.CONFLICT,
      layer,
      module,
      details: { pgConstraint },
    });
  }

  if (pgCode === PgErrorCode.ForeignKeyViolation) {
    const customMessage = pgConstraint ? constraints[pgConstraint] : undefined;

    throw new CoreException({
      message:
        customMessage ??
        (isBatch
          ? `One or more ${entity} records have an invalid reference`
          : `Invalid reference on ${entity}`),
      code: 'INVALID_REFERENCE',
      httpStatus: HttpStatus.BAD_REQUEST,
      layer,
      module,
      details: { pgConstraint },
    });
  }

  if (pgCode === PgErrorCode.NotNullViolation) {
    throw new CoreException({
      message: `Missing required field: ${pgColumn ?? 'unknown'}`,
      code: 'MISSING_REQUIRED_FIELD',
      httpStatus: HttpStatus.BAD_REQUEST,
      layer,
      module,
      details: { pgColumn },
    });
  }

  if (pgCode === PgErrorCode.CheckViolation) {
    const customMessage = pgConstraint ? checks?.[pgConstraint] : undefined;

    throw new CoreException({
      message:
        customMessage ??
        (isBatch
          ? `One or more ${entity} records failed a validation rule`
          : `Invalid ${entity} data`),
      code: 'CHECK_VIOLATION',
      httpStatus: HttpStatus.BAD_REQUEST,
      layer,
      module,
      details: { pgConstraint },
    });
  }

  throw new CoreException({
    message: isBatch
      ? `Unable to save ${entity} records`
      : `Unable to save ${entity}`,
    code: `${entity.toUpperCase().replace(/\s+/g, '_')}_DB_ERROR`,
    httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
    layer,
    module,
    details: { pgCode, pgConstraint },
  });
}

export type ErrorLayerOption = 'REPOSITORY' | 'LIB' | 'SERVICE';

export function throwAccountPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'account',
    module: 'ACCOUNT',
    layer,
    payload,
    constraints: {
      accounts_account_number_unique: Array.isArray(payload)
        ? 'One or more account numbers already exist'
        : `Account number ${payload?.accountNumber} already exists`,
      accounts_customer_id_customers_id_fk: 'Customer does not exist',
      accounts_product_id_account_products_id_fk:
        'Account product does not exist',
      accounts_office_id_offices_id_fk: 'Office does not exist',
      accounts_tenant_id_businesses_id_fk: 'Organization does not exist',
      accounts_created_by_users_id_fk: 'Creator user does not exist',
      accounts_approved_by_users_id_fk: 'Approver user does not exist',
    },
  });
}

export function throwAccountProductPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'account product',
    module: 'ACCOUNT_PRODUCT',
    layer,
    payload,
    constraints: {
      uq_account_products_tenant_code: Array.isArray(payload)
        ? 'One or more account product codes already exist'
        : `Product code ${payload.code} already exists`,
      account_products_tenant_id_businesses_id_fk:
        'Organization does not exist',
      account_products_control_gl_account_id_general_ledgers_id_fk:
        'Control GL account does not exist',
      account_products_income_gl_account_id_general_ledgers_id_fk:
        'Income GL account does not exist',
      account_products_expense_gl_account_id_general_ledgers_id_fk:
        'Expense GL account does not exist',
      account_products_fee_income_gl_account_id_general_ledgers_id_fk:
        'Fee income GL account does not exist',
      account_products_charity_gl_account_id_general_ledgers_id_fk:
        'Charity GL account does not exist',
      account_products_created_by_users_id_fk: 'Creator user does not exist',
      account_products_approved_by_users_id_fk: 'Approver user does not exist',
    },
  });
}

export function throwGeneralLedgerPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'general ledger',
    module: 'GENERAL_LEDGER',
    payload,
    layer,
    constraints: {
      idx_gl_tenant_code_unique: Array.isArray(payload)
        ? 'One or more GL codes already exist for this tenant'
        : `GL code ${payload.code} already exists for this tenant`,
      general_ledgers_parent_id_general_ledgers_id_fk:
        'Parent GL account does not exist',
      general_ledgers_tenant_id_businesses_id_fk: 'Organization does not exist',
      general_ledgers_created_by_users_id_fk: 'Creator user does not exist',
      general_ledgers_approved_by_users_id_fk: 'Approver user does not exist',
    },
  });
}

export function throwJournalEntryPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'journal entry',
    module: 'LEDGER',
    payload,
    layer,
    constraints: {
      journal_entries_transaction_id_transactions_id_fk:
        'Referenced transaction does not exist',
      journal_entries_office_id_offices_id_fk: 'Office does not exist',
      journal_entries_tenant_id_businesses_id_fk: 'Organization does not exist',
      journal_entries_created_by_users_id_fk: 'Creator user does not exist',
      journal_entries_approved_by_users_id_fk: 'Approver user does not exist',
    },
  });
}

export function throwJournalEntryLinePgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'journal entry line',
    module: 'LEDGER',
    layer,
    payload,
    constraints: {
      journal_entry_lines_journal_entry_id_journal_entries_id_fk:
        'Journal entry does not exist',
      journal_entry_lines_gl_account_id_general_ledgers_id_fk:
        'GL account does not exist',
      journal_entry_lines_tenant_id_businesses_id_fk:
        'Organization does not exist',
    },
    checks: {
      chk_debit_xor_credit: Array.isArray(payload)
        ? 'Each journal line must have either debit or credit greater than zero, not both or zero'
        : 'Journal line must have either debit or credit greater than zero, not both or zero',
    },
  });
}

export function throwCustomerPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'customer',
    module: 'CUSTOMER',
    layer,
    payload,
    constraints: {
      idx_customers_tenant_email_unique: Array.isArray(payload)
        ? 'One or more customer email addresses already exist for this organization'
        : `Customer with email ${payload?.emailAddress} already exists`,
      idx_customers_tenant_external_id_unique: Array.isArray(payload)
        ? 'One or more customer external IDs already exist for this organization'
        : `Customer with external ID ${payload?.externalId} already exists`,
      customers_tenant_id_businesses_id_fk: 'Organization does not exist',
      customers_office_id_offices_id_fk: 'Office does not exist',
      customers_created_by_users_id_fk: 'Creator user does not exist',
      customers_approved_by_users_id_fk: 'Approver user does not exist',
    },
  });
}

export function throwLienPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'lien',
    module: 'LIEN',
    layer,
    payload,
    constraints: {
      idx_liens_tenant_reference_unique: Array.isArray(payload)
        ? 'One or more lien references already exist for this organization'
        : `Lien reference ${payload?.reference} already exists`,
      liens_account_id_accounts_id_fk: 'Account does not exist',
      liens_tenant_id_businesses_id_fk: 'Organization does not exist',
      liens_created_by_users_id_fk: 'Creator user does not exist',
      liens_approved_by_users_id_fk: 'Approver user does not exist',
      liens_released_by_users_id_fk: 'Releaser user does not exist',
    },
  });
}

export function throwTransactionPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'transaction',
    module: 'TRANSACTION',
    layer,
    payload,
    constraints: {
      idx_transactions_tenant_reference_unique: Array.isArray(payload)
        ? 'One or more transaction references already exist for this organization'
        : `Transaction reference ${payload?.reference} already exists`,
      transactions_sender_account_id_accounts_id_fk:
        'Sender account does not exist',
      transactions_receiver_account_id_accounts_id_fk:
        'Receiver account does not exist',
      transactions_tenant_id_businesses_id_fk: 'Organization does not exist',
      transactions_office_id_offices_id_fk: 'Office does not exist',
      transactions_created_by_users_id_fk: 'Creator user does not exist',
      transactions_approved_by_users_id_fk: 'Approver user does not exist',
    },
    checks: {
      chk_transactions_at_least_one_account: Array.isArray(payload)
        ? 'One or more transactions must specify a sender or receiver account'
        : 'Transaction must specify a sender or receiver account',
    },
  });
}

export function throwUserPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'user',
    module: 'USER',
    layer,
    payload,
    constraints: {
      idx_users_tenant_email_unique: Array.isArray(payload)
        ? 'One or more user email addresses already exist for this organization'
        : `User with email ${payload?.emailAddress} already exists`,
      users_secret_key_unique: Array.isArray(payload)
        ? 'One or more user secret keys already exist'
        : 'User secret key already exists',
      users_tenant_id_businesses_id_fk: 'Organization does not exist',
      users_role_id_roles_id_fk: 'Role does not exist',
      users_office_id_offices_id_fk: 'Office does not exist',
      users_created_by_users_id_fk: 'Creator user does not exist',
      users_approved_by_users_id_fk: 'Approver user does not exist',
    },
  });
}

export function throwRolePgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'role',
    module: 'ROLE',
    layer,
    payload,
    constraints: {
      idx_roles_tenant_name_unique: Array.isArray(payload)
        ? 'One or more role names already exist for this organization'
        : `Role ${payload?.name} already exists`,
      roles_tenant_id_businesses_id_fk: 'Organization does not exist',
      roles_created_by_users_id_fk: 'Creator user does not exist',
      roles_approved_by_users_id_fk: 'Approver user does not exist',
    },
  });
}

export function throwOfficePgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'office',
    module: 'OFFICE',
    layer,
    payload,
    constraints: {
      idx_offices_tenant_code_unique: Array.isArray(payload)
        ? 'One or more office codes already exist for this organization'
        : `Office code ${payload?.code} already exists for this organization`,
      idx_offices_tenant_single_hq: Array.isArray(payload)
        ? 'One or more organizations already have a head office'
        : 'A head office already exists for this organization',
      offices_tenant_id_businesses_id_fk: 'Organization does not exist',
      offices_created_by_users_id_fk: 'Creator user does not exist',
    },
  });
}

export function throwUserOfficePgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'user office',
    module: 'OFFICE',
    layer,
    payload,
    constraints: {
      user_offices_tenant_id_user_id_office_id_pk: Array.isArray(payload)
        ? 'One or more user office assignments already exist'
        : 'User office assignment already exists',
      idx_user_offices_tenant_user_office_active: Array.isArray(payload)
        ? 'One or more active user office assignments already exist'
        : 'Active user office assignment already exists',
      user_offices_tenant_id_businesses_id_fk: 'Organization does not exist',
      user_offices_user_id_users_id_fk: 'User does not exist',
      user_offices_office_id_offices_id_fk: 'Office does not exist',
      user_offices_created_by_users_id_fk: 'Creator user does not exist',
    },
  });
}

export function throwLoanSchedulePgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'loan schedule',
    module: 'LOAN',
    layer,
    payload,
    constraints: {
      loan_schedules_account_id_accounts_id_fk: 'Account does not exist',
      loan_schedules_tenant_id_businesses_id_fk: 'Organization does not exist',
      loan_schedules_created_by_users_id_fk: 'Creator user does not exist',
    },
  });
}

export function throwSavingsDetailPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'savings detail',
    module: 'SAVINGS',
    layer,
    payload,
    constraints: {
      savings_details_account_id_pkey: Array.isArray(payload)
        ? 'One or more savings details already exist for an account'
        : 'Savings details already exist for this account',
      savings_details_account_id_accounts_id_fk: 'Account does not exist',
      savings_details_tenant_id_businesses_id_fk: 'Organization does not exist',
      savings_details_fee_income_gl_account_id_general_ledgers_id_fk:
        'Fee income GL account does not exist',
    },
  });
}

export function throwLoanDetailPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'loan detail',
    module: 'LOAN',
    layer,
    payload,
    constraints: {
      loan_details_account_id_pkey: Array.isArray(payload)
        ? 'One or more loan details already exist for an account'
        : 'Loan details already exist for this account',
      loan_details_account_id_accounts_id_fk: 'Account does not exist',
      loan_details_tenant_id_businesses_id_fk: 'Organization does not exist',
      loan_details_disbursement_account_id_accounts_id_fk:
        'Disbursement account does not exist',
      loan_details_repayment_account_id_accounts_id_fk:
        'Repayment account does not exist',
      loan_details_income_gl_account_id_general_ledgers_id_fk:
        'Income GL account does not exist',
      loan_details_fee_income_gl_account_id_general_ledgers_id_fk:
        'Fee income GL account does not exist',
      loan_details_expense_gl_account_id_general_ledgers_id_fk:
        'Expense GL account does not exist',
      loan_details_charity_gl_account_id_general_ledgers_id_fk:
        'Charity GL account does not exist',
    },
  });
}

export function throwKycTierPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'kyc tier',
    module: 'KYC',
    layer,
    payload,
    constraints: {
      idx_tenant_kyc_tiers_tenant_tier_type_unique: Array.isArray(payload)
        ? 'One or more KYC tiers already exist for this tier and customer type'
        : `KYC tier ${payload?.tier} already exists for this customer type`,
      tenant_kyc_tiers_tenant_id_businesses_id_fk:
        'Organization does not exist',
      tenant_kyc_tiers_created_by_users_id_fk: 'Creator user does not exist',
      tenant_kyc_tiers_approved_by_users_id_fk: 'Approver user does not exist',
    },
  });
}

export function throwBusinessPgError(
  error: unknown,
  payload: DbErrorPayload = [],
  options: {
    layer: ErrorLayerOption;
  },
) {
  const { layer } = options;
  return throwPgError(error, {
    entity: 'organization',
    module: 'BUSINESS',
    layer,
    payload,
    constraints: {
      businesses_email_address_unique: Array.isArray(payload)
        ? 'One or more organization email addresses already exist'
        : `Organization with email ${payload?.emailAddress} already exists`,
      businesses_short_name_unique: Array.isArray(payload)
        ? 'One or more organization references already exist'
        : `Organization reference ${payload?.reference} already exists`,
    },
  });
}
