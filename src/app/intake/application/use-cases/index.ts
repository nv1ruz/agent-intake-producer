import type { DecideCandidateUseCase } from './decide-candidate.use-case.js';
import type { GetReceiptUseCase } from './get-receipt.use-case.js';
import type { GetStatusUseCase } from './get-status.use-case.js';
import type { IngestFeedUseCase } from './ingest-feed.use-case.js';
import type { ListCandidatesUseCase } from './list-candidates.use-case.js';
import type { SubmitUnitUseCase } from './submit-unit.use-case.js';
import type { TakeUnitUseCase } from './take-unit.use-case.js';

export * from './decide-candidate.use-case.js';
export * from './get-receipt.use-case.js';
export * from './get-status.use-case.js';
export * from './ingest-feed.use-case.js';
export * from './list-candidates.use-case.js';
export * from './submit-unit.use-case.js';
export * from './take-unit.use-case.js';

export interface IIntakeUseCases {
  ingestFeed: IngestFeedUseCase;
  takeUnit: TakeUnitUseCase;
  submitUnit: SubmitUnitUseCase;
  listCandidates: ListCandidatesUseCase;
  decideCandidate: DecideCandidateUseCase;
  getReceipt: GetReceiptUseCase;
  getStatus: GetStatusUseCase;
}
