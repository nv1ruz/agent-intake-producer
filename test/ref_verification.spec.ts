import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AgentIntakeReceipt, validateAgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import { describe, expect, it } from 'vitest';
import { createIntakeModule, type IntakeModule } from '../src/app/intake/composition-root.js';
import type { IUnitSubmitResultInputDto } from '../src/app/intake/domain/dtos/index.js';
import type { IIdentityEntity } from '../src/app/intake/domain/entities/index.js';
import {
  REF_CHECKER_ACTOR,
  ReceiptComposerService,
} from '../src/app/intake/domain/services/index.js';
import {
  openStore,
  type Store,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';
import { EProcessStatus } from '../src/common/interfaces/index.js';
import { airVerify, makeSigner } from './helpers/air.js';

const ingestIdentity: IIdentityEntity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: IIdentityEntity = { id: 'worker-1', type: 'agent', role: 'worker' };

const { signer, publicKey } = makeSigner();

function makeRepo(): { repo: string; sha: string } {
  const repo = mkdtempSync(join(tmpdir(), 'producer-repo-'));
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test']);
  mkdirSync(join(repo, 'src', 'reports'), { recursive: true });
  writeFileSync(join(repo, 'src', 'reports', 'pdf.ts'), 'export const render = () => {};\n');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'init']);
  const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  return { repo, sha };
}

function setupStore(projectId: string, projectRepo: string | null): Store {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-refs-')), 'store.sqlite'));
  if (projectRepo) {
    store.db
      .prepare('insert into projects (id, repo, branch, created_at) values (?, ?, ?, ?)')
      .run(projectId, projectRepo, 'main', new Date().toISOString());
  }
  return store;
}

async function takeLeasedUnit(module: IntakeModule, projectId: string) {
  const ingest = await module.useCases.ingestFeed.execute({
    identity: ingestIdentity,
    source: { system: 'discord', type: 'channel', id: 'soporte' },
    scope: { project: { system: 'git', type: 'repository', id: projectId } },
    records: [
      {
        id: 'm1',
        source: { system: 'discord', type: 'message', id: 'src-m1' },
        container: { system: 'discord', type: 'channel', id: 'soporte' },
        author: { type: 'human', id: 'discord:4711' },
        occurred_at: '2026-03-09T14:31:00Z',
        text: 'cuando exporto el reporte semanal a PDF me sale sin fechas',
      },
      {
        id: 'm2',
        source: { system: 'discord', type: 'message', id: 'src-m2' },
        container: { system: 'discord', type: 'channel', id: 'soporte' },
        author: { type: 'human', id: 'discord:4712' },
        occurred_at: '2026-03-09T15:02:00Z',
        text: 'me pasa lo mismo con el de marzo',
        links: { reply_to: 'm1' },
      },
    ],
  });
  expect(ingest.status).toBe(EProcessStatus.SUCCESS);
  const taken = await module.useCases.takeUnit.execute({ identity: workerIdentity });
  if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
    throw new Error('take failed');
  const uids = taken.data.unit.records.map((record) => record.uid);
  if (uids.length !== 2) throw new Error('expected two records in the unit');
  return { lease: taken.data.lease_token, recordUids: uids as [string, string] };
}

function claim(
  lease: string,
  recordUids: [string, string],
  ref: Record<string, unknown>,
): { lease_token: string; result: IUnitSubmitResultInputDto } {
  return {
    lease_token: lease,
    result: {
      claims: [
        {
          statement: 'The weekly PDF report ships without dates.',
          class: 'bug',
          evidence: [
            { record_uid: recordUids[0], excerpt: 'sin fechas' },
            { record_uid: recordUids[1], excerpt: 'me pasa lo mismo' },
          ],
          verdict: 'located',
          findings: [
            {
              ref: ref as { system: string; type: string; id: string },
              note: 'The renderer drops the date header when the report is weekly.',
            },
          ],
        },
      ],
    },
  };
}

async function receiptOf(store: Store, receiptId: string): Promise<AgentIntakeReceipt> {
  const row = store.db
    .prepare('select receipt_json from receipts where receipt_id = ?')
    .get(receiptId) as { receipt_json: string };
  return JSON.parse(row.receipt_json) as AgentIntakeReceipt;
}

describe('ref verification', () => {
  it('grounds a claim when the finding ref exists at the cited commit', async () => {
    const { repo, sha } = makeRepo();
    const store = setupStore('nv1-ai', repo);
    const module = createIntakeModule({ store, signer });
    const { lease, recordUids } = await takeLeasedUnit(module, 'nv1-ai');

    const result = await module.useCases.submitUnit.execute({
      identity: workerIdentity,
      ...claim(lease, recordUids, {
        system: 'git',
        type: 'file',
        id: 'src/reports/pdf.ts',
        version: sha,
      }),
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    expect(result.data?.receipts[0]?.claim_level).toBe('grounded');

    const emitted = result.data?.receipts[0];
    if (!emitted) return;
    const receipt = await receiptOf(store, emitted.receipt_id);
    expect(receipt.verification.status).toBe('passed');
    expect(receipt.verification.checks).toHaveLength(1);
    expect(receipt.verification.checks[0]).toMatchObject({
      name: 'finding_ref_exists',
      status: 'passed',
      verifier: { actor: REF_CHECKER_ACTOR, evidence_source: 'system_of_record' },
    });
    expect(receipt.verification.checks[0]?.evidence_ids).toHaveLength(1);
    expect(receipt.verification.verifier ?? null).not.toMatchObject(receipt.actor);
    expect(receipt.outcome.claim_level).toBe('grounded');
    expect(validateAgentIntakeReceipt(receipt).ok).toBe(true);

    const verified = airVerify(receipt, publicKey);
    expect(verified.status, verified.output).toBe(0);
  });

  it('checks a finding without a version against the project branch head', async () => {
    const { repo, sha } = makeRepo();
    const store = setupStore('nv1-ai', repo);
    const module = createIntakeModule({ store, signer });
    const { lease, recordUids } = await takeLeasedUnit(module, 'nv1-ai');

    const result = await module.useCases.submitUnit.execute({
      identity: workerIdentity,
      ...claim(lease, recordUids, { system: 'git', type: 'file', id: 'src/reports/pdf.ts' }),
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    expect(result.data?.receipts[0]?.claim_level).toBe('grounded');
    const emitted = result.data?.receipts[0];
    if (!emitted) return;
    const receipt = await receiptOf(store, emitted.receipt_id);
    const refEvidence = receipt.evidence.find((item) => item.kind === 'code_reference');
    expect(refEvidence?.ref).toMatchObject({
      system: 'git',
      id: 'src/reports/pdf.ts',
      version: sha,
    });
  });

  it('does not ground a claim when the ref is missing at the cited commit', async () => {
    const { repo, sha } = makeRepo();
    const store = setupStore('nv1-ai', repo);
    const module = createIntakeModule({ store, signer });
    const { lease, recordUids } = await takeLeasedUnit(module, 'nv1-ai');

    const result = await module.useCases.submitUnit.execute({
      identity: workerIdentity,
      ...claim(lease, recordUids, {
        system: 'git',
        type: 'file',
        id: 'src/reports/missing.ts',
        version: sha,
      }),
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    expect(result.data?.receipts[0]?.claim_level).toBe('corroborated');

    const emitted = result.data?.receipts[0];
    if (!emitted) return;
    const receipt = await receiptOf(store, emitted.receipt_id);
    expect(receipt.verification.status).toBe('failed');
    expect(receipt.verification.checks[0]).toMatchObject({
      status: 'failed',
      verifier: { actor: REF_CHECKER_ACTOR, evidence_source: 'system_of_record' },
    });
    const verified = airVerify(receipt, publicKey);
    expect(verified.status, verified.output).toBe(0);
  });

  it('leaves the claim cited when the project has no configured repo', async () => {
    const store = setupStore('nv1-ai', null);
    const module = createIntakeModule({ store, signer });
    const { lease, recordUids } = await takeLeasedUnit(module, 'nv1-ai');

    const result = await module.useCases.submitUnit.execute({
      identity: workerIdentity,
      ...claim(lease, recordUids, {
        system: 'git',
        type: 'file',
        id: 'src/reports/pdf.ts',
        version: 'a1b2c3d4',
      }),
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    expect(result.data?.receipts[0]?.claim_level).toBe('corroborated');

    const emitted = result.data?.receipts[0];
    if (!emitted) return;
    const receipt = await receiptOf(store, emitted.receipt_id);
    expect(receipt.verification.status).toBe('unverified');
    expect(receipt.verification.checks).toHaveLength(0);
  });

  it('never lets a self-check ground a claim', () => {
    const entry = {
      uid: 'r1',
      record: {
        id: 'r1',
        source: { system: 'discord', type: 'message', id: 'm1' },
        occurred_at: '2026-03-09T14:31:00Z',
        text: 'texto',
      },
      feedCommitment: {
        feed_id: 'f1',
        algorithm: 'sha256' as const,
        root: '0'.repeat(64),
        construction: 'air-feed-merkle/v1' as const,
        record_count: 1,
      },
    };
    const composer = new ReceiptComposerService(() => 'test-receipt');
    const receipt = composer.composeClaimReceipt({
      actor: REF_CHECKER_ACTOR,
      unitId: 'u1',
      unitRecords: [entry],
      startedAt: '2026-03-10T02:00:00Z',
      issuedAt: '2026-03-10T02:01:00Z',
      draft: {
        statement: 'Self checked claim.',
        className: 'bug',
        verdict: 'located',
        findings: [{ ref: { system: 'git', type: 'file', id: 'src/a.ts' }, note: 'n' }],
        missing: [],
        citations: [
          { entry, excerpt: 'texto' },
          {
            entry: {
              ...entry,
              uid: 'r2',
              record: {
                ...entry.record,
                id: 'r2',
                author: { type: 'human', id: 'discord:4712' },
              },
            },
            excerpt: 'otro texto',
          },
        ],
      },
      refChecks: [{ passed: true, version: 'abc123', method: 'git cat-file -e abc123:src/a.ts' }],
    });

    expect(receipt.outcome.claim_level).toBe('corroborated');
    expect(validateAgentIntakeReceipt(receipt).ok).toBe(true);
  });
});
