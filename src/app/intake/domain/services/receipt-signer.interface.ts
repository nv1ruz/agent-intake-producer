import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';

export interface IReceiptSigner {
  readonly keyId: string;
  readonly signer: { type: 'agent'; id: string };
  sign(receipt: AgentIntakeReceipt, signedAt: string): Promise<AgentIntakeReceipt>;
}
