import type { AgentIntakeExternalReference } from '@nv1ruz/agent-intake-receipt';
import type { IIdentityEntity } from '../entities/index.js';

export interface IFeedIngestPayloadDto {
  identity: IIdentityEntity;
  source: AgentIntakeExternalReference;
  scope?: { project?: AgentIntakeExternalReference };
  records: unknown[];
}

export interface IFeedIngestResultDto {
  batch_id: string | null;
  feed_id: string | null;
  root: string | null;
  record_count: number;
  accepted: number;
  duplicated: number;
}
