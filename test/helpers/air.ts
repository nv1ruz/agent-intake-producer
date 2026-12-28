import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReceiptSigner } from '../../src/air/signer.js';

const AIR_VERIFY_BIN = fileURLToPath(
  new URL('../../node_modules/.bin/air-verify', import.meta.url),
);

export function makeSigner(
  keyId = 'test-key-1',
  id = 'intake-producer@test',
): { signer: ReceiptSigner; publicKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  const raw = spki.subarray(spki.length - 32);
  return {
    signer: { keyId, signer: { type: 'agent', id }, privateKey },
    publicKey: Buffer.from(raw).toString('base64url'),
  };
}

export function airVerify(
  receipt: unknown,
  publicKey: string,
): { status: number | null; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'air-verify-'));
  const file = join(dir, 'receipt.json');
  writeFileSync(file, JSON.stringify(receipt, null, 2));
  const result = spawnSync(AIR_VERIFY_BIN, [file, '--key', publicKey, '--strict'], {
    encoding: 'utf8',
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}
