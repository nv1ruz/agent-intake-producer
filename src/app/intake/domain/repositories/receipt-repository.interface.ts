import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import type { IReceiptEntity } from '../entities/index.js';

/**
 * Recibos AIR emitidos. Append-only: `save` inserta y nunca actualiza; la
 * decisión humana sobre un candidato es un recibo nuevo con `parentReceiptId`.
 */
export interface IReceiptRepository {
  save(receipt: IReceiptEntity): void;
  findById(receiptId: string): IReceiptEntity | null;
  findByParentId(parentReceiptId: string): { receiptId: string } | null;
  listSupportingByCandidateId(candidateId: string): AgentIntakeReceipt[];
  count(): number;
}
