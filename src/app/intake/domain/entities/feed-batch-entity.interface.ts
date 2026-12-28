import type { AirFeedDocument, AirFeedRecord, AirFeedScope } from '@nv1ruz/agent-intake-receipt';

/** Identidad de origen de un record (system/type/id) usada para deduplicar. */
export interface IFeedSourceKeyEntity {
  system: string;
  type: string;
  id: string;
}

/** Batch `air-feed/v1` persistido con su root Merkle y documento original. */
export interface IFeedBatchEntity {
  id: string;
  feedId: string;
  source: unknown;
  scope: AirFeedScope | null;
  window: { from: string; to: string };
  recordCount: number;
  root: string;
  document: AirFeedDocument;
  createdAt: string;
}

/** Record normalizado tal como se persiste, con su batch y campos indexados. */
export interface IFeedRecordEntity {
  uid: string;
  recordId: string;
  sourceSystem: string;
  sourceType: string;
  sourceId: string;
  containerSystem: string | null;
  containerType: string | null;
  containerId: string | null;
  occurredAt: string;
  text: string;
  record: AirFeedRecord;
  createdAt: string;
}
