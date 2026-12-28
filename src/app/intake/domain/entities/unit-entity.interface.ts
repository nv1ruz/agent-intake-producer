import type { AgentIntakeFeedCommitment, AirFeedRecord } from '@nv1ruz/agent-intake-receipt';

export type UnitStatus = 'pending' | 'leased' | 'done';

export interface ISegmentRecordEntity {
  uid: string;
  record: AirFeedRecord;
  projectId: string | null;
}

export interface IUnitDraftEntity {
  id: string;
  projectId: string | null;
  containerKey: string | null;
  records: ISegmentRecordEntity[];
}

export interface IUnitEntity {
  id: string;
  projectId: string | null;
  containerKey: string | null;
  records: Array<{ uid: string }>;
}

export interface IUnitRecordWithUidEntity {
  uid: string;
  record: AirFeedRecord;
}

export interface IUnitRecordEntryEntity {
  uid: string;
  record: AirFeedRecord;
  feedCommitment: AgentIntakeFeedCommitment;
}

export interface ILeasedUnitEntity {
  id: string;
  projectId: string | null;
  leaseExpiresAt: string | null;
  updatedAt: string;
}
