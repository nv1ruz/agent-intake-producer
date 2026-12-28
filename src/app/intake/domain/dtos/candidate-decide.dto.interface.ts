import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import type { IIdentityEntity } from '../entities/index.js';

export interface ICandidateDecidePayloadDto {
  identity: IIdentityEntity;
  receipt_id: string;
  decision: 'accepted' | 'rejected';
  notes?: string;
}

export interface ICandidateDecideResultDto {
  receipt: AgentIntakeReceipt;
}
