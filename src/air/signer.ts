import { createPrivateKey, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerSecret } from '../redact.js';

export interface ReceiptSigner {
  keyId: string;
  signer: { type: 'agent'; id: string };
  privateKey: KeyObject;
}

export const DEFAULT_SIGNER_ID = 'intake-producer@0.1';

export function loadSignerFromEnv(env: NodeJS.ProcessEnv = process.env): ReceiptSigner {
  const keyId = env.AIR_KEY_ID;
  if (!keyId) throw new Error('AIR_KEY_ID is required');
  const fromFile = env.AIR_SIGNING_KEY_FILE
    ? readFileSync(env.AIR_SIGNING_KEY_FILE, 'utf8')
    : undefined;
  const raw = fromFile ?? env.AIR_SIGNING_KEY;
  if (!raw) throw new Error('AIR_SIGNING_KEY_FILE or AIR_SIGNING_KEY is required');
  registerSecret(raw);
  return {
    keyId,
    signer: { type: 'agent', id: env.AIR_SIGNER_ID ?? DEFAULT_SIGNER_ID },
    privateKey: createPrivateKey(raw),
  };
}
