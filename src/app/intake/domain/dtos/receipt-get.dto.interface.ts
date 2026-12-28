import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import type { IIdentityEntity } from '../entities/index.js';

export interface IReceiptGetPayloadDto {
  identity: IIdentityEntity;
  receipt_id: string;
}

export interface IReceiptGetResultDto {
  receipt: AgentIntakeReceipt;
}
