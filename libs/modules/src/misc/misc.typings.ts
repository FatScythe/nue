import {
  AccountProducts,
  Accounts,
  Customers,
  Transactions,
} from '@libs/database';

export type MetadataTargetTable =
  'customers' | 'accounts' | 'transactions' | 'account_products';

export interface MetadataTableConfig {
  table:
    | typeof Customers
    | typeof Accounts
    | typeof Transactions
    | typeof AccountProducts;
  idColumn:
    | typeof Customers.id
    | typeof Accounts.id
    | typeof Transactions.id
    | typeof AccountProducts.id;
  tenantIdColumn:
    | typeof Customers.tenantId
    | typeof Accounts.tenantId
    | typeof Transactions.tenantId
    | typeof AccountProducts.tenantId;
  officeIdColumn:
    | typeof Customers.officeId
    | typeof Accounts.officeId
    | typeof Transactions.officeId
    | null;
  metadataColumn:
    | typeof Customers.metadata
    | typeof Accounts.metadata
    | typeof Transactions.metadata
    | typeof AccountProducts.metadata;
  updatedAtColumn:
    | typeof Customers.updatedAt
    | typeof Accounts.updatedAt
    | typeof Transactions.updatedAt
    | typeof AccountProducts.updatedAt;
  deletedAtColumn?:
    | typeof Customers.deletedAt
    | typeof Accounts.deletedAt
    | typeof Transactions.deletedAt
    | typeof AccountProducts.deletedAt;
  notFoundCode: string;
  updateFailedCode: string;
}

export const METADATA_TARGET_CONFIG: Record<
  MetadataTargetTable,
  MetadataTableConfig
> = {
  customers: {
    table: Customers,
    idColumn: Customers.id,
    tenantIdColumn: Customers.tenantId,
    officeIdColumn: Customers.officeId,
    metadataColumn: Customers.metadata,
    updatedAtColumn: Customers.updatedAt,
    deletedAtColumn: Customers.deletedAt,
    notFoundCode: 'CUSTOMER_NOT_FOUND',
    updateFailedCode: 'CUSTOMER_LOOP_ENTRY_FAILED',
  },
  accounts: {
    table: Accounts,
    idColumn: Accounts.id,
    tenantIdColumn: Accounts.tenantId,
    officeIdColumn: Accounts.officeId,
    metadataColumn: Accounts.metadata,
    updatedAtColumn: Accounts.updatedAt,
    deletedAtColumn: Accounts.deletedAt,
    notFoundCode: 'ACCOUNT_NOT_FOUND',
    updateFailedCode: 'ACCOUNT_LOOP_ENTRY_FAILED',
  },
  transactions: {
    table: Transactions,
    idColumn: Transactions.id,
    tenantIdColumn: Transactions.tenantId,
    officeIdColumn: Transactions.officeId,
    metadataColumn: Transactions.metadata,
    updatedAtColumn: Transactions.updatedAt,
    deletedAtColumn: Transactions.deletedAt,
    notFoundCode: 'TRANSACTION_NOT_FOUND',
    updateFailedCode: 'TRANSACTION_LOOP_ENTRY_FAILED',
  },
  account_products: {
    table: AccountProducts,
    idColumn: AccountProducts.id,
    tenantIdColumn: AccountProducts.tenantId,
    officeIdColumn: null,
    metadataColumn: AccountProducts.metadata,
    updatedAtColumn: AccountProducts.updatedAt,
    deletedAtColumn: AccountProducts.deletedAt,
    notFoundCode: 'ACCOUNT_PRODUCT_NOT_FOUND',
    updateFailedCode: 'ACCOUNT_PRODUCT_LOOP_ENTRY_FAILED',
  },
};

export interface UpsertLoopEntryInput {
  target: MetadataTargetTable;
  recordId: string;
  tenantId: number;
  name: string;
  value: unknown;
  isKyc?: boolean;
  extraPayload?: Record<string, unknown>;
  officeId: number | null;
}
