import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createIntakeModule } from '../src/app/intake/composition-root.js';
import type { IIdentityEntity } from '../src/app/intake/domain/entities/index.js';
import {
  loadSignerFromEnv,
  logEvent,
  setLogSink,
} from '../src/app/intake/infrastructure/external-services/index.js';
import { openStore } from '../src/app/intake/infrastructure/repositories/sqlite/index.js';
import { EProcessStatus } from '../src/common/interfaces/index.js';

const ingestIdentity: IIdentityEntity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: IIdentityEntity = { id: 'worker-1', type: 'agent', role: 'worker' };
const humanIdentity: IIdentityEntity = { id: 'nv1ruz', type: 'human', role: 'human' };

function makePrivateKeyPem(): { pem: string; publicKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: Buffer.from(spki.subarray(spki.length - 32)).toString('base64url'),
  };
}

describe('secret hygiene', () => {
  it('loads the signing key from the environment file and keeps it out of logs, responses and store', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'producer-hygiene-'));
    const { pem, publicKey } = makePrivateKeyPem();
    const keyFile = join(dir, 'signing.pem');
    writeFileSync(keyFile, pem);

    const captured: string[] = [];
    setLogSink((line) => captured.push(line));
    try {
      const signer = loadSignerFromEnv({
        AIR_KEY_ID: 'test-key-1',
        AIR_SIGNING_KEY_FILE: keyFile,
        AIR_SIGNER_ID: 'intake-producer@test',
      });
      expect(signer.keyId).toBe('test-key-1');
      expect(signer.signer.id).toBe('intake-producer@test');

      const storePath = join(dir, 'store.sqlite');
      const store = openStore(storePath);
      const module = createIntakeModule({ store, signer });

      const ingested = await module.useCases.ingestFeed.execute({
        identity: ingestIdentity,
        source: { system: 'discord', type: 'channel', id: 'soporte' },
        scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
        records: [
          {
            id: 'm1',
            source: { system: 'discord', type: 'message', id: 'src-m1' },
            container: { system: 'discord', type: 'channel', id: 'soporte' },
            author: { type: 'human', id: 'discord:4711' },
            occurred_at: '2026-03-09T14:31:00Z',
            text: 'el reporte sale sin fechas',
          },
        ],
      });
      expect(ingested.status).toBe(EProcessStatus.SUCCESS);

      const taken = await module.useCases.takeUnit.execute({ identity: workerIdentity });
      if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
        throw new Error('take failed');
      const recordUid = taken.data.unit.records[0]?.uid;
      if (!recordUid) throw new Error('no record');
      const submitted = await module.useCases.submitUnit.execute({
        identity: workerIdentity,
        lease_token: taken.data.lease_token,
        result: {
          claims: [
            {
              statement: 'The report ships without dates.',
              class: 'bug',
              evidence: [{ record_uid: recordUid, excerpt: 'sin fechas' }],
              verdict: 'unclear',
              findings: [],
            },
          ],
        },
      });
      expect(submitted.status).toBe(EProcessStatus.SUCCESS);
      if (submitted.status !== EProcessStatus.SUCCESS) return;
      const receiptId = submitted.data?.receipts[0]?.receipt_id;
      if (!receiptId) return;

      const decided = await module.useCases.decideCandidate.execute({
        identity: humanIdentity,
        receipt_id: receiptId,
        decision: 'accepted',
      });
      expect(decided.status).toBe(EProcessStatus.SUCCESS);

      // A caller logging a secret by accident is redacted by key name and by value.
      logEvent('info', 'debug.secret', { private_key: pem, note: `leaked ${pem}` });

      const responses = JSON.stringify({ ingested, taken, submitted, decided });
      expect(responses).not.toContain('PRIVATE KEY');
      expect(responses).not.toContain(publicKey.slice(0, 12) + pem.slice(0, 12));

      const logText = captured.join('\n');
      expect(logText).toContain('feed.ingested');
      expect(logText).toContain('unit.submitted');
      expect(logText).toContain('candidate.decided');
      expect(logText).not.toContain('PRIVATE KEY');
      expect(logText).not.toContain(pem.split('\n')[2] ?? 'nonexistent-line');
      expect(logText).toContain('[REDACTED]');

      const storeBytes = readFileSync(storePath, 'utf8');
      expect(storeBytes).not.toContain('PRIVATE KEY');
      expect(storeBytes).not.toContain(pem.split('\n')[2] ?? 'nonexistent-line');
      store.close();
    } finally {
      setLogSink((line) => process.stdout.write(`${line}\n`));
    }
  });

  it('fails fast when the signing environment is incomplete', () => {
    expect(() => loadSignerFromEnv({})).toThrow(/AIR_KEY_ID/);
    expect(() => loadSignerFromEnv({ AIR_KEY_ID: 'k' })).toThrow(/AIR_SIGNING_KEY/);
  });

  it('keeps secrets and runtime state out of git', () => {
    const gitignore = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8');
    for (const pattern of ['.env', 'store/', 'node_modules/', '*.pem', '*.key']) {
      expect(gitignore).toContain(pattern);
    }
  });
});
