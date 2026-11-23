import { Currency } from '@libs/database';

export type TransactionLegIdentifier =
  | {
      accountId: string;
      accountNumber?: never;
      glAccountId?: never;
      glAccountCode?: never;
    }
  | {
      accountNumber: string;
      accountId?: never;
      glAccountId?: never;
      glAccountCode?: never;
    }
  | {
      glAccountId: string;
      accountId?: never;
      accountNumber?: never;
      glAccountCode?: never;
    }
  | {
      glAccountCode: string;
      accountId?: never;
      accountNumber?: never;
      glAccountId?: never;
    };

export type TransactionPayload = {
  amountMajor: string;
} & TransactionLegIdentifier;

export type FeePayload =
  | { glId: string; glCode?: never; amountMajor: string }
  | { glCode: string; glId?: never; amountMajor: string };

export type TransferPayload = {
  referenceNumber: string;
  comments: string;
  currencyCode?: Currency.Ngn;
  fee?: FeePayload;
  transactionDate?: string;
} & (
  | { debits: TransactionPayload[]; credits: TransactionPayload[] }
  | {
      customerAccounts: Extract<
        TransactionPayload,
        { accountId: string } | { accountNumber: string }
      >[];
      debits: TransactionPayload[];
      operationType: 'credit' | 'debit';
    }
  | {
      customerAccounts: Extract<
        TransactionPayload,
        { accountId: string } | { accountNumber: string }
      >[];
      credits: TransactionPayload[];
      operationType: 'credit' | 'debit';
    }
);
