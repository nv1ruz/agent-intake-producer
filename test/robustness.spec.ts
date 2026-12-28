import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AgentIntakeReceipt, validateAgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import { beforeAll, describe, expect, it } from 'vitest';
import { createIntakeModule, type IntakeModule } from '../src/app/intake/composition-root.js';
import type { IUnitSubmitResultInputDto } from '../src/app/intake/domain/dtos/index.js';
import type { IIdentityEntity } from '../src/app/intake/domain/entities/index.js';
import { generateSigningKey } from '../src/app/intake/infrastructure/driving-adapters/cli/index.js';
import {
  openStore,
  type Store,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';
import { EProcessStatus } from '../src/common/interfaces/index.js';
import { makeSigner } from './helpers/air.js';

const ingestIdentity: IIdentityEntity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: IIdentityEntity = { id: 'worker-1', type: 'agent', role: 'worker' };
const humanOne: IIdentityEntity = { id: 'human-1', type: 'human', role: 'human' };
const humanTwo: IIdentityEntity = { id: 'human-2', type: 'human', role: 'human' };
const readerIdentity: IIdentityEntity = { id: 'ops-reader', type: 'agent', role: 'reader' };

const { signer } = makeSigner();

let store: Store;
let module: IntakeModule;

beforeAll(() => {
  store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-robust-')), 'store.sqlite'));
  module = createIntakeModule({ store, signer });
});

function rowCount(sql: string, ...params: Array<string | number | null>): number {
  return (store.db.prepare(sql).get(...params) as { n: number }).n;
}

function receiptOf(receiptId: string): AgentIntakeReceipt {
  const row = store.db
    .prepare('select receipt_json from receipts where receipt_id = ?')
    .get(receiptId) as { receipt_json: string };
  return JSON.parse(row.receipt_json) as AgentIntakeReceipt;
}

async function ingestOne(sourceId: string, text: string, author = 'discord:4711'): Promise<string> {
  const result = await module.useCases.ingestFeed.execute({
    identity: ingestIdentity,
    source: { system: 'discord', type: 'channel', id: 'soporte' },
    scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
    records: [
      {
        id: sourceId,
        source: { system: 'discord', type: 'message', id: sourceId },
        container: { system: 'discord', type: 'channel', id: 'soporte' },
        author: { type: 'human', id: author },
        occurred_at: '2026-03-09T14:31:00Z',
        text,
      },
    ],
  });
  if (result.status !== EProcessStatus.SUCCESS) throw new Error('ingest failed');
  const taken = await module.useCases.takeUnit.execute({ identity: workerIdentity });
  if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
    throw new Error('take failed');
  const uid = taken.data.unit.records[0]?.uid;
  if (!uid) throw new Error('no record');
  return `${taken.data.lease_token}\u0000${uid}`;
}

function leaseAndUid(packed: string): { lease: string; uid: string } {
  const [lease, uid] = packed.split('\u0000');
  if (!lease || !uid) throw new Error('bad lease');
  return { lease, uid };
}

function submitClaim(lease: string, uid: string, statement: string, excerpt: string) {
  const result: IUnitSubmitResultInputDto = {
    claims: [
      {
        statement,
        class: 'bug',
        evidence: [{ record_uid: uid, excerpt }],
        verdict: 'unclear',
        findings: [],
      },
    ],
  };
  return module.useCases.submitUnit.execute({
    identity: workerIdentity,
    lease_token: lease,
    result,
  });
}

describe('robustness fixes', () => {
  it('deduplicates two claims with the same statement inside one submission', async () => {
    const ingested = await module.useCases.ingestFeed.execute({
      identity: ingestIdentity,
      source: { system: 'discord', type: 'channel', id: 'soporte' },
      scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
      records: [
        {
          id: 'dup-a',
          source: { system: 'discord', type: 'message', id: 'dup-a' },
          container: { system: 'discord', type: 'channel', id: 'soporte' },
          author: { type: 'human', id: 'discord:4711' },
          occurred_at: '2026-03-09T14:31:00Z',
          text: 'el reporte sale sin fechas',
        },
        {
          id: 'dup-b',
          source: { system: 'discord', type: 'message', id: 'dup-b' },
          container: { system: 'discord', type: 'channel', id: 'soporte' },
          author: { type: 'human', id: 'discord:4712' },
          occurred_at: '2026-03-09T14:32:00Z',
          text: 'otra vez sale sin fechas',
          links: { reply_to: 'dup-a' },
        },
      ],
    });
    expect(ingested.status).toBe(EProcessStatus.SUCCESS);
    const taken = await module.useCases.takeUnit.execute({ identity: workerIdentity });
    if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
      throw new Error('take failed');
    const [first, second] = taken.data.unit.records;
    if (!first || !second) throw new Error('records missing');

    const result = await module.useCases.submitUnit.execute({
      identity: workerIdentity,
      lease_token: taken.data.lease_token,
      result: {
        claims: [
          {
            statement: 'Weekly report misses dates.',
            class: 'bug',
            evidence: [{ record_uid: first.uid, excerpt: 'sale sin fechas' }],
            verdict: 'unclear',
            findings: [],
          },
          {
            statement: 'weekly report misses dates',
            class: 'bug',
            evidence: [{ record_uid: second.uid, excerpt: 'sale sin fechas' }],
            verdict: 'unclear',
            findings: [],
          },
        ],
      },
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    expect(result.data?.receipts).toHaveLength(2);
    const [candidateReceipt, duplicateReceipt] = result.data?.receipts ?? [];
    if (!candidateReceipt || !duplicateReceipt) return;

    const duplicate = receiptOf(duplicateReceipt.receipt_id);
    expect(duplicate.outcome.disposition).toBe('duplicate');
    expect(duplicate.investigation.related[0]).toMatchObject({
      relationship: 'duplicate_of',
      ref: { id: candidateReceipt.receipt_id },
    });
    expect(
      rowCount(
        "select count(*) as n from candidates where dedupe_key = 'weekly report misses dates'",
      ),
    ).toBe(1);

    const listed = await module.useCases.listCandidates.execute({ identity: readerIdentity });
    if (listed.status !== EProcessStatus.SUCCESS) return;
    const candidate = listed.data?.candidates.find(
      (item) => item.receipt_id === candidateReceipt.receipt_id,
    );
    expect(candidate?.mentions).toBe(2);
  });

  it('keeps one open candidate when two submissions race with the same statement', async () => {
    const a = leaseAndUid(await ingestOne('race-a', 'falla el guardado rapido'));
    const b = leaseAndUid(await ingestOne('race-b', 'tambien falla el guardado'));

    const [first, second] = await Promise.all([
      submitClaim(a.lease, a.uid, 'Quick save fails.', 'falla el guardado'),
      submitClaim(b.lease, b.uid, 'Quick save fails.', 'falla el guardado'),
    ]);
    expect(
      first.status === EProcessStatus.SUCCESS && second.status === EProcessStatus.SUCCESS,
    ).toBe(true);
    if (first.status !== EProcessStatus.SUCCESS || second.status !== EProcessStatus.SUCCESS) return;

    const firstId = first.data?.receipts[0]?.receipt_id;
    const secondId = second.data?.receipts[0]?.receipt_id;
    if (!firstId || !secondId) return;
    const receipts = [receiptOf(firstId), receiptOf(secondId)];
    const dispositions = receipts.map((receipt) => receipt.outcome.disposition).sort();
    expect(dispositions).toEqual(['candidate', 'duplicate']);
    expect(
      rowCount(
        "select count(*) as n from candidates where dedupe_key = 'quick save fails' and status = 'open'",
      ),
    ).toBe(1);
  });

  it('accepts only one decision when two humans decide the same candidate concurrently', async () => {
    const unit = leaseAndUid(await ingestOne('race-c', 'el login no carga en safari'));
    const submitted = await submitClaim(
      unit.lease,
      unit.uid,
      'Login breaks on Safari.',
      'no carga en safari',
    );
    if (submitted.status !== EProcessStatus.SUCCESS) throw new Error('submit failed');
    const receiptId = submitted.data?.receipts[0]?.receipt_id;
    if (!receiptId) throw new Error('no receipt');

    const [one, two] = await Promise.all([
      module.useCases.decideCandidate.execute({
        identity: humanOne,
        receipt_id: receiptId,
        decision: 'accepted',
      }),
      module.useCases.decideCandidate.execute({
        identity: humanTwo,
        receipt_id: receiptId,
        decision: 'rejected',
      }),
    ]);

    const outcomes = [one, two];
    expect(outcomes.filter((outcome) => outcome.status === EProcessStatus.SUCCESS)).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status !== EProcessStatus.SUCCESS);
    expect(rejected?.status === EProcessStatus.SUCCESS).toBe(false);
    if (rejected && rejected.status === EProcessStatus.INVALID) {
      expect(rejected.issues?.[0]?.code).toBe('candidate.already_decided');
    }
    expect(
      rowCount('select count(*) as n from receipts where parent_receipt_id = ?', receiptId),
    ).toBe(1);
  });

  it('fails the ref check when the cited version is not a commit sha', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'producer-robust-repo-'));
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
    execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test']);
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
    execFileSync('git', ['-C', repo, 'add', '.']);
    execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'init']);

    const local = openStore(
      join(mkdtempSync(join(tmpdir(), 'producer-robust-ref-')), 'store.sqlite'),
    );
    const localModule = createIntakeModule({ store: local, signer });
    local.db
      .prepare('insert into projects (id, repo, branch, created_at) values (?, ?, ?, ?)')
      .run('nv1-ai', repo, 'main', new Date().toISOString());
    await localModule.useCases.ingestFeed.execute({
      identity: ingestIdentity,
      source: { system: 'discord', type: 'channel', id: 'soporte' },
      scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
      records: [
        {
          id: 'bad-v',
          source: { system: 'discord', type: 'message', id: 'bad-v' },
          container: { system: 'discord', type: 'channel', id: 'soporte' },
          author: { type: 'human', id: 'discord:4711' },
          occurred_at: '2026-03-09T14:31:00Z',
          text: 'el archivo a no se carga',
        },
      ],
    });
    const taken = await localModule.useCases.takeUnit.execute({ identity: workerIdentity });
    if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
      throw new Error('take failed');
    const recordUid = taken.data.unit.records[0]?.uid;
    if (!recordUid) throw new Error('no record');
    const submitted = await localModule.useCases.submitUnit.execute({
      identity: workerIdentity,
      lease_token: taken.data.lease_token,
      result: {
        claims: [
          {
            statement: 'File a does not load.',
            class: 'bug',
            evidence: [{ record_uid: recordUid, excerpt: 'no se carga' }],
            verdict: 'located',
            findings: [
              {
                ref: { system: 'git', type: 'file', id: 'src/a.ts', version: '--help' },
                note: 'n',
              },
            ],
          },
        ],
      },
    });
    expect(submitted.status).toBe(EProcessStatus.SUCCESS);
    if (submitted.status !== EProcessStatus.SUCCESS) return;
    const receiptId = submitted.data?.receipts[0]?.receipt_id;
    if (!receiptId) return;
    const stored = local.db
      .prepare('select receipt_json from receipts where receipt_id = ?')
      .get(receiptId) as { receipt_json: string };
    const composed = JSON.parse(stored.receipt_json) as AgentIntakeReceipt;
    expect(composed.verification.status).toBe('failed');
    expect(composed.outcome.claim_level).toBe('cited');
    expect(composed.verification.checks[0]?.status).toBe('failed');
    expect(composed.verification.checks[0]?.method).toContain('not a commit sha');
    expect(validateAgentIntakeReceipt(composed).ok).toBe(true);
    local.close();
  });

  it('refuses to overwrite an existing signing key without force', () => {
    const dir = mkdtempSync(join(tmpdir(), 'producer-robust-key-'));
    const file = join(dir, 'signing.pem');
    generateSigningKey(file, 'k1');
    const original = lstatSync(file).mtimeMs;
    expect(() => generateSigningKey(file, 'k1')).toThrow(/refusing to overwrite/);
    generateSigningKey(file, 'k2', { force: true });
    expect(lstatSync(file).mtimeMs).toBeGreaterThanOrEqual(original);
  });
});
