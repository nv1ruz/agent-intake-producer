import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import type { IIdentityEntity } from '../entities/index.js';

/** Entrada para leer un recibo guardado. */
export interface IReceiptGetPayloadDto {
  identity: IIdentityEntity;
  receipt_id: string;
}

/** Recibo AIR almacenado, verbatim. */
export interface IReceiptGetResultDto {
  receipt: AgentIntakeReceipt;
}
