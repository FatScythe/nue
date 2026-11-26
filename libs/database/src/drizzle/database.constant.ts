export const DEFAULT_API_KEY = 'nsk_live_7a2b9c51e3d84f026m9q1r4s8v0w';

export const DEFAULT_ACC_PRODUCT_SAVINGS_ID =
  '018f6232-2d88-71e3-97cc-44a6971901a1';
export const DEFAULT_ACC_PRODUCT_LOAN_ID =
  '018f6232-2d88-71e3-97cc-44a6971902b2';

export const DEFAULT_MALE_CUSTOMER_ID = '01a0f64c-dc41-72ab-b490-59f7885edbb8';
export const DEFAULT_FEMALE_CUSTOMER_ID =
  '01a0f64c-dc44-7e33-a444-529feb330061';
export const DEFAULT_BUSINESS_CUSTOMER_ID =
  '01a0f64c-dc44-7e33-a444-52a0a98a0201';

export const DEFAULT_MALE_ACCOUNT_ID = '01a0f6b5-c43b-72fd-b350-5a510ac7be20';
export const DEFAULT_FEMALE_ACCOUNT_ID = '01a0f6b5-c43d-7c1b-9658-688740fdcba2';
export const DEFAULT_BUSINESS_ACCOUNT_ID =
  '01a0f6b5-c43d-7c1b-9658-68880b568f0c';

export const DEFAULT_OTP_SECRET_KEY = 'JBSWY3DPEHPK3PXP';

export const DEFAULT_GL_DEPOSIT_CODE = '3310';
export const DEFAULT_GL_DEPOSIT_FEE_CODE = '9050';

export const DEFAULT_GL_LOAN_DEPOSIT_CODE = '8310';
export const DEFAULT_GL_LOAN_FEE_CODE = '9010';

export const GL_UUID_SAVINGS_CONTROL = 'gl_uuid_liability_savings_control';
export const GL_UUID_SAVINGS_FEES = 'gl_uuid_income_fees';
export const GL_UUID_LOAN_PORTFOLIO = 'gl_uuid_asset_loan_portfolio';
export const GL_UUID_LOAN_INTEREST = 'gl_uuid_income_loan_interest';
export const GL_UUID_LOAN_PROVISION = 'gl_uuid_expense_loan_provision';
export const GL_UUID_LOAN_FEES = 'gl_uuid_income_loan_fees';
export const GL_UUID_INVESTMENT_CONTROL =
  'gl_uuid_liability_investment_control';
export const GL_UUID_INVESTMENT_PROFIT = 'gl_uuid_income_investment_profit';
export const GL_UUID_CHARITY = 'gl_uuid_liability_charity';

export const ACCOUNT_PRODUCT_PROTECTED_FIELDS: ReadonlyArray<string> = [
  'id',
  'tenantId',
  'accountId',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'status',
];
