import type { AgentIntakeFeedCommitment, AirFeedRecord } from '@nv1ruz/agent-intake-receipt';

/** Estados de una unidad de trabajo. */
export type UnitStatus = 'pending' | 'leased' | 'done';

/** Record de entrada de la segmentación con su proyecto. */
export interface ISegmentRecordEntity {
  uid: string;
  record: AirFeedRecord;
  projectId: string | null;
}

/** Unidad propuesta por la segmentación antes de persistirse. */
export interface IUnitDraftEntity {
  id: string;
  projectId: string | null;
  containerKey: string | null;
  records: ISegmentRecordEntity[];
}

/** Unidad a persistir: metadatos y uids de sus records. */
export interface IUnitEntity {
  id: string;
  projectId: string | null;
  containerKey: string | null;
  records: Array<{ uid: string }>;
}

/** Record devuelto por `unit_take` con su uid interno. */
export interface IUnitRecordWithUidEntity {
  uid: string;
  record: AirFeedRecord;
}

/** Record de una unidad en submit, con el commitment del batch que lo trajo. */
export interface IUnitRecordEntryEntity {
  uid: string;
  record: AirFeedRecord;
  feedCommitment: AgentIntakeFeedCommitment;
}

/** Unidad con lease activo, tal como la ve el submit. */
export interface ILeasedUnitEntity {
  id: string;
  projectId: string | null;
  leaseExpiresAt: string | null;
  updatedAt: string;
}
