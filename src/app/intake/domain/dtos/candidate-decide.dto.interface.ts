import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import type { IIdentityEntity } from '../entities/index.js';

/** Entrada del caso de uso de decisión humana. */
export interface ICandidateDecidePayloadDto {
  identity: IIdentityEntity;
  receipt_id: string;
  decision: 'accepted' | 'rejected';
  notes?: string;
}

/** Recibo nuevo que supersede al candidato decidido. */
export interface ICandidateDecideResultDto {
  receipt: AgentIntakeReceipt;
}
