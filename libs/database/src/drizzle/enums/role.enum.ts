export enum Resources {
  Office = 'office',
  Customer = 'customer',
  Account = 'account',
  Transaction = 'transaction',
  Lien = 'lien',
  Loan = 'loan',
  Ledger = 'ledger',
  Product = 'product',

  // portal specific
  Team = 'team',
  Kyc = 'kyc',
  Api = 'api',
  Role = 'role',
  Configuration = 'configuration',
}

export enum RoleStatus {
  PendingApproval = 'pending_approval', // maker makes a request for checker...
  Rejected = 'rejected', // checker rejects maker request...
  Active = 'active',
  Inactive = 'inactive',
}
