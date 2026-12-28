import { createPrivateKey, type KeyObject, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  type AgentIntakeReceipt,
  type AgentIntakeSignature,
  canonicalizeAgentIntakeSignaturePayload,
  withAgentIntakeReceiptContentHash,
} from '@nv1ruz/agent-intake-receipt';
import type { IReceiptSigner } from '../../domain/services/receipt-signer.interface.js';
import { registerSecret } from './json-logger.service.js';

/** Identidad de firmante por defecto si `AIR_SIGNER_ID` no está definida. */
export const DEFAULT_SIGNER_ID = 'intake-producer@0.1';

/** Opciones de construcción del firmante Ed25519. */
export interface IEd25519SignerOptions {
  keyId: string;
  signer: { type: 'agent'; id: string };
  privateKey: KeyObject;
}

/** Firmante de recibos con Ed25519; el hash y la firma salen del contrato AIR. */
export class Ed25519ReceiptSigner implements IReceiptSigner {
  public readonly keyId: string;
  public readonly signer: { type: 'agent'; id: string };
  private readonly privateKey: KeyObject;

  constructor(options: IEd25519SignerOptions) {
    this.keyId = options.keyId;
    this.signer = options.signer;
    this.privateKey = options.privateKey;
  }

  /**
   * Calcula el `content_hash` y firma el payload canónico
   * (`agent-intake-receipt-signature/v1.0`) con Ed25519; el recibo debe venir
   * validado y sin `integrity`.
   */
  public async sign(receipt: AgentIntakeReceipt, signedAt: string): Promise<AgentIntakeReceipt> {
    const hashed = await withAgentIntakeReceiptContentHash(receipt);
    const contentHash = hashed.integrity?.content_hash;
    if (!contentHash) throw new Error('content hash was not produced');

    const base: AgentIntakeSignature = {
      algorithm: 'ed25519',
      encoding: 'base64url',
      key_id: this.keyId,
      value: '',
      signer: this.signer,
      signed_at: signedAt,
      attests: 'observed',
    };
    const payload = canonicalizeAgentIntakeSignaturePayload(base, contentHash);
    const value = sign(null, Buffer.from(payload, 'utf8'), this.privateKey).toString('base64url');

    return {
      ...hashed,
      integrity: { content_hash: contentHash, signatures: [{ ...base, value }] },
    };
  }
}

/**
 * Carga la clave privada del entorno (`AIR_KEY_ID` + `AIR_SIGNING_KEY_FILE` o
 * `AIR_SIGNING_KEY`) y la registra para redacción en logs. Falla rápido si falta.
 */
export function loadSignerFromEnv(env: NodeJS.ProcessEnv = process.env): Ed25519ReceiptSigner {
  const keyId = env.AIR_KEY_ID;
  if (!keyId) throw new Error('AIR_KEY_ID is required');
  const fromFile = env.AIR_SIGNING_KEY_FILE
    ? readFileSync(env.AIR_SIGNING_KEY_FILE, 'utf8')
    : undefined;
  const raw = fromFile ?? env.AIR_SIGNING_KEY;
  if (!raw) throw new Error('AIR_SIGNING_KEY_FILE or AIR_SIGNING_KEY is required');
  registerSecret(raw);
  return new Ed25519ReceiptSigner({
    keyId,
    signer: { type: 'agent', id: env.AIR_SIGNER_ID ?? DEFAULT_SIGNER_ID },
    privateKey: createPrivateKey(raw),
  });
}
