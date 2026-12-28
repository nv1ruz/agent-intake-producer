import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AgentIntakeReceipt,
  type AgentIntakeSignature,
  canonicalizeAgentIntakeSignaturePayload,
  createAgentIntakeKeyResolver,
  validateAgentIntakeReceipt,
  verifyAgentIntakeReceiptIntegrity,
  withAgentIntakeReceiptContentHash,
} from '@nv1ruz/agent-intake-receipt';
import { describe, expect, it } from 'vitest';

const FIXTURE = fileURLToPath(
  new URL(
    '../node_modules/@nv1ruz/agent-intake-receipt/fixtures/discord-report.json',
    import.meta.url,
  ),
);

const AIR_VERIFY_BIN = fileURLToPath(new URL('../node_modules/.bin/air-verify', import.meta.url));

describe('AIR contract smoke', () => {
  it('hashes, signs and air-verifies a fixture receipt', async () => {
    const { integrity: _unsigned, ...rest } = JSON.parse(
      readFileSync(FIXTURE, 'utf8'),
    ) as AgentIntakeReceipt;
    const fixture = rest as AgentIntakeReceipt;

    const validated = validateAgentIntakeReceipt(fixture);
    expect(validated.ok).toBe(true);

    const hashed = await withAgentIntakeReceiptContentHash(fixture);
    const contentHash = hashed.integrity?.content_hash;
    if (!contentHash) throw new Error('content hash missing');

    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    const publicKeyB64 = Buffer.from(spki.subarray(spki.length - 32)).toString('base64url');

    const baseSignature: AgentIntakeSignature = {
      algorithm: 'ed25519',
      encoding: 'base64url',
      key_id: 'test-key-1',
      value: '',
      signer: { type: 'agent', id: 'intake-producer@test' },
      signed_at: fixture.timestamps.issued_at,
      attests: 'observed',
    };

    const payload = canonicalizeAgentIntakeSignaturePayload(baseSignature, contentHash);
    const value = sign(null, Buffer.from(payload, 'utf8'), privateKey).toString('base64url');
    const signed: AgentIntakeReceipt = {
      ...hashed,
      integrity: { content_hash: contentHash, signatures: [{ ...baseSignature, value }] },
    };

    const signedValidation = validateAgentIntakeReceipt(signed);
    expect(signedValidation.ok).toBe(true);

    const report = await verifyAgentIntakeReceiptIntegrity(signed, {
      resolve_public_key: createAgentIntakeKeyResolver({ keys: { 'test-key-1': publicKeyB64 } }),
    });
    expect(report.content_hash.state).toBe('verified');
    expect(report.signatures[0]?.cryptographic_state).toBe('verified');

    const dir = mkdtempSync(join(tmpdir(), 'air-smoke-'));
    const receiptPath = join(dir, 'receipt.json');
    writeFileSync(receiptPath, JSON.stringify(signed, null, 2));

    const res = spawnSync(AIR_VERIFY_BIN, [receiptPath, '--key', publicKeyB64, '--strict'], {
      encoding: 'utf8',
    });
    expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
  });
});
