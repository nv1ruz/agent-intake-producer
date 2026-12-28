import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';

export interface IReceiptEntity {
  receiptId: string;
  unitId: string | null;
  parentReceiptId: string | null;
  candidateId: string | null;
  dedupeKey: string | null;
  projectId: string | null;
  claimLevel: string | null;
  contentHash: string | null;
  receipt: AgentIntakeReceipt;
  createdAt: string;
}
