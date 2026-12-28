import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import type { IReceiptEntity } from '../entities/index.js';

export interface IReceiptRepository {
  save(receipt: IReceiptEntity): void;
  findById(receiptId: string): IReceiptEntity | null;
  findByParentId(parentReceiptId: string): { receiptId: string } | null;
  listSupportingByCandidateId(candidateId: string): AgentIntakeReceipt[];
  count(): number;
}
