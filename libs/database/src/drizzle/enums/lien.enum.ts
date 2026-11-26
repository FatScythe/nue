export enum LienStatus {
  Active = 'active',
  Released = 'released',
  Voided = 'voided',
  PendingApproval = 'pending_approval', // maker makes a request for checker...
  Rejected = 'rejected', // checker rejects maker request...
}
