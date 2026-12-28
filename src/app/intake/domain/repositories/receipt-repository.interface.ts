import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import type { IReceiptEntity } from '../entities/index.js';

/** Recibo de soporte de un candidato, con el candidato al que pertenece. */
export interface ICandidateSupportingReceipt {
  candidateId: string;
  receipt: AgentIntakeReceipt;
}

/**
 * Recibos AIR emitidos. Append-only: `save` inserta y nunca actualiza; la
 * decisión humana sobre un candidato es un recibo nuevo con `parentReceiptId`.
 */
export interface IReceiptRepository {
  save(receipt: IReceiptEntity): void;
  findById(receiptId: string): IReceiptEntity | null;
  findByParentId(parentReceiptId: string): { receiptId: string } | null;
  findByIds(receiptIds: readonly string[]): IReceiptEntity[];
  listSupportingByCandidateIds(candidateIds: readonly string[]): ICandidateSupportingReceipt[];
  count(): number;
}
