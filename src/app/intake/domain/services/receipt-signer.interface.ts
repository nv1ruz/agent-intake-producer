import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';

/**
 * Firma un recibo ya validado y devuelve una copia con `integrity` completa.
 * El importa que firma es la clave del productor; el cliente nunca ve la privada.
 */
export interface IReceiptSigner {
  readonly keyId: string;
  readonly signer: { type: 'agent'; id: string };
  sign(receipt: AgentIntakeReceipt, signedAt: string): Promise<AgentIntakeReceipt>;
}
