import { NodePgDatabase, NodePgTransaction } from 'drizzle-orm/node-postgres';
import { PgTable } from 'drizzle-orm/pg-core';

import { Resources } from '@libs/database/drizzle/enums';
import * as schema from '@libs/database/drizzle/schemas';

export type DBTransaction = NodePgTransaction<typeof schema, any>;
export type DBRawClient = NodePgDatabase<typeof schema>;

export type DBClient = DBRawClient | DBTransaction;

export type DbErrorPayload =
  Record<string, unknown> | Record<string, unknown>[];

// checks if it is drizzle col. extract the primitive type else return what was passed...
type UnwrapColumn<T> = T extends Date | Uint8Array
  ? T
  : T extends { _: { data: infer D } }
    ? D
    : T;

export type InferSelect<T> = [T] extends [never]
  ? never
  : T extends Date | Uint8Array
    ? T
    : T extends PgTable
      ? // if T is an entire table schema object (e.g. `selectFn: () => Users` | `selectFn: undefined`), return its full inferred row type...
        T['_']['inferSelect']
      : T extends Record<string, any>
        ? // if T is is a custom object ...
          {
            // we loop 2ru each key and check if it is drizzle column...
            [K in keyof T]: T[K] extends Date | Uint8Array
              ? T[K]
              : T[K] extends { _: { data: any } }
                ? UnwrapColumn<T[K]> // it is drizzle col. extract the primitive type...
                : T[K] extends PgTable // is it a entire table??...
                  ? T[K]['_']['inferSelect'] // we can just $inferSelect...
                  : T[K] extends Record<string, any>
                    ? InferSelect<T[K]> // rerun the loop...
                    : T[K]; // leave plain types...
          }
        : T;

export type RowLockMode = 'update' | 'no key update' | 'share' | 'key share';
export type RowLockConfig = {
  noWait?: boolean;
  skipLocked?: boolean;
  of?: any;
};

export type RolePermissions = {
  [Resources.Customer]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    approve: boolean;
  };
  [Resources.Product]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    approve: boolean;
  };
  [Resources.Account]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    approve: boolean;
  };
  [Resources.Transaction]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    approve: boolean;
  };
  [Resources.Lien]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    approve: boolean;
  };
  [Resources.Loan]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    disburse: boolean;
    repay: boolean;
    approve: boolean;
  };
  [Resources.Ledger]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    approve: boolean;
  };
  [Resources.Office]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
  };
  [Resources.Team]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    approve: boolean;
  };
  [Resources.Kyc]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    approve: boolean;
  };
  [Resources.Role]: {
    view: boolean;
    create: boolean;
    edit: boolean;
    deactivate: boolean;
    approve: boolean;
  };
  [Resources.Api]: {
    view: boolean;
    create: boolean;
    deactivate: boolean;
    edit: boolean;
    approve: boolean;
  };
  [Resources.Configuration]: {
    view: boolean;
    create: boolean;
    deactivate: boolean;
    edit: boolean;
    approve: boolean;
  };
};

export const resourceLabels: Record<Resources, string> = {
  [Resources.Office]: 'Office & Branches',
  [Resources.Customer]: 'Customer Management',
  [Resources.Kyc]: 'Customer Kyc Management',
  [Resources.Product]: 'Product Management',
  [Resources.Account]: 'Account Operations',
  [Resources.Transaction]: 'Transactions & Transfers',
  [Resources.Lien]: 'Lien Management',
  [Resources.Loan]: 'Loan Management',
  [Resources.Ledger]: 'General Ledger Management',
  [Resources.Team]: 'Team Management',
  [Resources.Role]: 'Role Management',
  [Resources.Api]: 'Api Management',
  [Resources.Configuration]: 'Configuration Management',
};

export const actionLabels: Record<string | CRUDOps, string> = {
  read: 'View / Read',
  create: 'Create / Add',
  update: 'Modify / Update',
  deactivate: 'Deactivate',
  transfer: 'Execute Transfers',
  deposit: 'Process Deposits',
  release: 'Release Lien',
  approve: 'Approve',
  disburse: 'Disburse Funds',
  repay: 'Process Repayment',
};

type CRUDOps = 'create' | 'read' | 'update' | 'delete';

export const validScopes = [
  // office...
  `${Resources.Office}:read`,
  `${Resources.Office}:create`,

  // customer...
  `${Resources.Customer}:read`,
  `${Resources.Customer}:create`,
  `${Resources.Customer}:update`,

  // product...
  `${Resources.Product}:read`,
  `${Resources.Product}:create`,
  `${Resources.Product}:update`,
  `${Resources.Product}:deactivate`,

  // account...
  `${Resources.Account}:read`,
  `${Resources.Account}:create`,
  `${Resources.Account}:update`,

  // transaction...
  `${Resources.Transaction}:read`,
  `${Resources.Transaction}:transfer`,
  `${Resources.Transaction}:deposit`,

  // lien...
  `${Resources.Lien}:read`,
  `${Resources.Lien}:create`,
  `${Resources.Lien}:release`,

  // loan...
  `${Resources.Loan}:read`,
  `${Resources.Loan}:update`,
  `${Resources.Loan}:approve`,
  `${Resources.Loan}:disburse`,
  `${Resources.Loan}:repay`,

  // ledger...
  `${Resources.Ledger}:read`,
] as const satisfies ReadonlyArray<`${Resources}:${string | CRUDOps}`>;

export type ApiScope = (typeof validScopes)[number];

export interface KycLoopEntries {
  bvn?: string;
  nin?: string;
  tin?: string;
  rcNumber?: string;
}

export interface CustomerLoopEntries {
  title?: string;
  nextOfKin?: string;
  kyc?: KycLoopEntries;
  [key: string]: unknown;
}

export interface AccountLoopEntries {
  nuban?: string;
}

export interface AccountOverrideEntry {
  field: string; // e.g., 'interestRate', 'minBalance', 'adminFee'
  previousValue: string; // The product default or prior value
  newValue: string; // The custom overridden value
  reason: string; // Mandatory business justification (e.g., "Negotiated VIP rate")
  approvedBy: string; // User ID of the manager/admin who authorized it
  createdAt: string; // ISO timestamp of when the override was applied
}
