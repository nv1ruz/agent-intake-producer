export type ClaimClass = 'bug' | 'feature' | 'question' | 'docs_gap' | 'incident';
export type CandidateStatus = 'open' | 'dismissed' | 'accepted';

export interface ICandidateEntity {
  id: string;
  projectId: string | null;
  dedupeKey: string;
  status: CandidateStatus;
  receiptId: string;
  statement: string;
  claimClass: string;
  createdAt: string;
  updatedAt: string;
}
