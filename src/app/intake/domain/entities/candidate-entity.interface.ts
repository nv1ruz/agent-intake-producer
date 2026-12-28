/** Clases de afirmación admitidas por el contrato AIR. */
export type ClaimClass = 'bug' | 'feature' | 'question' | 'docs_gap' | 'incident';
/** Estados del ciclo de vida de un candidato. */
export type CandidateStatus = 'open' | 'dismissed' | 'accepted';

/** Fila de estado de un candidato (identidad, estado y recibo vigente). */
export interface ICandidateEntity {
  id: string;
  projectId: string | null;
  dedupeKey: string;
  status: CandidateStatus;
  receiptId: string;
  statement: string;
  claimClass: ClaimClass;
  createdAt: string;
  updatedAt: string;
}
