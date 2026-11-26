export enum AccountStatus {
  PendingApproval = 'pending_approval', // maker makes a request for checker...
  Rejected = 'rejected', // checker rejects maker request or onboarding failed: application was turned down during the pending stage...
  Pending = 'pending',
  Active = 'active', // fully operational: can send and receive funds
  Suspended = 'suspended', // temporarily restricted: usually for internal review or minor compliance issues
  Frozen = 'frozen', // legally/hard blocked: zero movement allowed (liens, court orders, or AML red flags)
  Closed = 'closed', // relationship terminated: account is inactive and cannot be reused
}
