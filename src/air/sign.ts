import { sign } from 'node:crypto';
import {
  type AgentIntakeReceipt,
  type AgentIntakeSignature,
  canonicalizeAgentIntakeSignaturePayload,
  withAgentIntakeReceiptContentHash,
} from '@nv1ruz/agent-intake-receipt';
import type { ReceiptSigner } from './signer.js';

/**
 * Adds the content hash and an Ed25519 signature (agent-intake-receipt-signature/v1.0)
 * to a validated receipt. The receipt must already carry `integrity`-free fields.
 */
export async function signAirReceipt(
  receipt: AgentIntakeReceipt,
  signer: ReceiptSigner,
  signedAt: string,
): Promise<AgentIntakeReceipt> {
  const hashed = await withAgentIntakeReceiptContentHash(receipt);
  const contentHash = hashed.integrity?.content_hash;
  if (!contentHash) throw new Error('content hash was not produced');

  const base: AgentIntakeSignature = {
    algorithm: 'ed25519',
    encoding: 'base64url',
    key_id: signer.keyId,
    value: '',
    signer: signer.signer,
    signed_at: signedAt,
    attests: 'observed',
  };
  const payload = canonicalizeAgentIntakeSignaturePayload(base, contentHash);
  const value = sign(null, Buffer.from(payload, 'utf8'), signer.privateKey).toString('base64url');

  return {
    ...hashed,
    integrity: { content_hash: contentHash, signatures: [{ ...base, value }] },
  };
}
