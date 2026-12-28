import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type AgentIntakeReceipt,
  type AirFeedRecord,
  validateAgentIntakeReceipt,
} from '@nv1ruz/agent-intake-receipt';
import { describe, expect, it } from 'vitest';
import { createIntakeModule, type IntakeModule } from '../src/app/intake/composition-root.js';
import type { IIdentityEntity } from '../src/app/intake/domain/entities/index.js';
import {
  openStore,
  type Store,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';
import { EProcessStatus } from '../src/common/interfaces/index.js';
import { airVerify, makeSigner } from './helpers/air.js';

const ingestIdentity: IIdentityEntity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: IIdentityEntity = { id: 'worker-1', type: 'agent', role: 'worker' };
const humanIdentity: IIdentityEntity = { id: 'nv1ruz', type: 'human', role: 'human' };
const readerIdentity: IIdentityEntity = { id: 'ops-reader', type: 'agent', role: 'reader' };

const { signer, publicKey } = makeSigner();

interface Case {
  store: Store;
  module: IntakeModule;
  receiptId: string;
}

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

function newStore(projectId: string, repo: string | null): Store {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-cand-')), 'store.sqlite'));
  if (repo) {
    store.db
      .prepare('insert into projects (id, repo, branch, created_at) values (?, ?, ?, ?)')
      .run(projectId, repo, 'main', new Date().toISOString());
  }
  return store;
}

function evidenceRecords(): AirFeedRecord[] {
  return [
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
  ];
}

async function groundedCase(projectId = 'nv1-ai'): Promise<Case> {
  const { repo, sha } = makeRepo();
  const store = newStore(projectId, repo);
  const module = createIntakeModule({ store, signer });
  await module.useCases.ingestFeed.execute({
    identity: ingestIdentity,
    source: { system: 'discord', type: 'channel', id: 'soporte' },
    scope: { project: { system: 'git', type: 'repository', id: projectId } },
    records: evidenceRecords(),
  });
  const taken = await module.useCases.takeUnit.execute({ identity: workerIdentity });
  if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
    throw new Error('take failed');
  const [u1, u2] = taken.data.unit.records.map((r) => r.uid);
  if (!u1 || !u2) throw new Error('records missing');
  const result = await module.useCases.submitUnit.execute({
    identity: workerIdentity,
    lease_token: taken.data.lease_token,
    result: {
      claims: [
        {
          statement: 'The weekly PDF report ships without dates.',
          class: 'bug',
          evidence: [
            { record_uid: u1, excerpt: 'sin fechas' },
            { record_uid: u2, excerpt: 'me pasa lo mismo' },
          ],
          verdict: 'located',
          findings: [
            {
              ref: { system: 'git', type: 'file', id: 'src/reports/pdf.ts', version: sha },
              note: 'The renderer drops the date header when the report is weekly.',
            },
          ],
        },
      ],
    },
  });
  if (result.status !== EProcessStatus.SUCCESS)
    throw new Error(`submit failed: ${JSON.stringify(result.issues)}`);
  const receiptId = result.data?.receipts[0]?.receipt_id;
  if (!receiptId) throw new Error('no receipt');
  return { store, module, receiptId };
}

async function citedCase(projectId = 'otro'): Promise<Case> {
  const store = newStore(projectId, null);
  const module = createIntakeModule({ store, signer });
  await module.useCases.ingestFeed.execute({
    identity: ingestIdentity,
    source: { system: 'discord', type: 'channel', id: 'soporte' },
    scope: { project: { system: 'git', type: 'repository', id: projectId } },
    records: [
      {
        id: 'q1',
        source: { system: 'discord', type: 'message', id: 'src-q1' },
        container: { system: 'discord', type: 'channel', id: 'soporte' },
        author: { type: 'human', id: 'discord:4800' },
        occurred_at: '2026-03-09T16:00:00Z',
        text: 'el export a csv pierde las tildes',
      },
    ],
  });
  const taken = await module.useCases.takeUnit.execute({ identity: workerIdentity });
  if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
    throw new Error('take failed');
  const uid = taken.data.unit.records[0]?.uid;
  if (!uid) throw new Error('record missing');
  const result = await module.useCases.submitUnit.execute({
    identity: workerIdentity,
    lease_token: taken.data.lease_token,
    result: {
      claims: [
        {
          statement: 'The CSV export loses accents.',
          class: 'bug',
          evidence: [{ record_uid: uid, excerpt: 'pierde las tildes' }],
          verdict: 'unclear',
          findings: [],
        },
      ],
    },
  });
  if (result.status !== EProcessStatus.SUCCESS)
    throw new Error(`submit failed: ${JSON.stringify(result.issues)}`);
  const receiptId = result.data?.receipts[0]?.receipt_id;
  if (!receiptId) throw new Error('no receipt');
  return { store, module, receiptId };
}

function row(store: Store, receiptId: string): AgentIntakeReceipt {
  const found = store.db
    .prepare('select receipt_json from receipts where receipt_id = ?')
    .get(receiptId) as { receipt_json: string };
  return JSON.parse(found.receipt_json) as AgentIntakeReceipt;
}

describe('candidate_list', () => {
  it('lists open candidates with title, class, project, level and evidence', async () => {
    const grounded = await groundedCase();
    const cited = await citedCase('otro');

    const result = await grounded.module.useCases.listCandidates.execute({
      identity: readerIdentity,
    });
    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    const candidates = result.data?.candidates ?? [];
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      receipt_id: grounded.receiptId,
      title: 'The weekly PDF report ships without dates.',
      class: 'bug',
      project: 'nv1-ai',
      claim_level: 'grounded',
      mentions: 1,
    });
    expect(candidates[0]?.evidence).toHaveLength(3);

    const other = await cited.module.useCases.listCandidates.execute({ identity: readerIdentity });
    if (other.status !== EProcessStatus.SUCCESS) return;
    expect(other.data?.candidates[0]).toMatchObject({ project: 'otro', claim_level: 'cited' });

    const filtered = await cited.module.useCases.listCandidates.execute({
      identity: readerIdentity,
      project: 'otro',
      class: 'bug',
    });
    if (filtered.status !== EProcessStatus.SUCCESS) return;
    expect(filtered.data?.candidates).toHaveLength(1);
    const none = await cited.module.useCases.listCandidates.execute({
      identity: readerIdentity,
      project: 'nv1-ai',
    });
    if (none.status !== EProcessStatus.SUCCESS) return;
    expect(none.data?.candidates).toHaveLength(0);
  });

  it('excludes noise and decided candidates and keeps the original receipt intact', async () => {
    const grounded = await groundedCase();
    const originalBefore = row(grounded.store, grounded.receiptId);

    const decision = await grounded.module.useCases.decideCandidate.execute({
      identity: humanIdentity,
      receipt_id: grounded.receiptId,
      decision: 'accepted',
      notes: 'Confirmed, worth working on.',
    });
    expect(decision.status).toBe(EProcessStatus.SUCCESS);

    const listed = await grounded.module.useCases.listCandidates.execute({
      identity: readerIdentity,
    });
    if (listed.status !== EProcessStatus.SUCCESS) return;
    expect(listed.data?.candidates).toHaveLength(0);

    expect(row(grounded.store, grounded.receiptId)).toEqual(originalBefore);
  });
});

describe('candidate_decide', () => {
  it('accepts a grounded candidate with a new signed receipt that supersedes the original', async () => {
    const grounded = await groundedCase();
    const result = await grounded.module.useCases.decideCandidate.execute({
      identity: humanIdentity,
      receipt_id: grounded.receiptId,
      decision: 'accepted',
      notes: 'Confirmed, worth working on.',
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    const decidedReceipt = result.data?.receipt;
    if (!decidedReceipt) return;
    expect(decidedReceipt.receipt_id).not.toBe(grounded.receiptId);

    const decision = row(grounded.store, decidedReceipt.receipt_id);
    const original = row(grounded.store, grounded.receiptId);
    expect(validateAgentIntakeReceipt(decision).ok).toBe(true);
    expect(decision.actor).toMatchObject({ type: 'agent', id: 'intake-producer@test' });
    expect(decision.outcome.acceptance).toMatchObject({
      status: 'accepted',
      actor: { type: 'human', id: 'nv1ruz' },
      notes: 'Confirmed, worth working on.',
    });
    expect(decision.outcome.claim_level).toBe('accepted');
    expect(decision.lineage.parent_receipt_refs[0]).toMatchObject({ id: grounded.receiptId });
    expect(decision.lineage.references[0]).toMatchObject({
      relationship: 'supersedes',
      ref: { id: grounded.receiptId },
    });
    expect(decision.human_interventions[0]).toMatchObject({
      kind: 'approval',
      actor: { type: 'human', id: 'nv1ruz' },
    });
    expect(decision.claim).toEqual(original.claim);
    expect(decision.evidence).toEqual(original.evidence);

    const verified = airVerify(decision, publicKey);
    expect(verified.status, verified.output).toBe(0);
    expect(verified.status).toBe(0);
  });

  it('records a rejection without raising the claim level', async () => {
    const grounded = await groundedCase();
    const result = await grounded.module.useCases.decideCandidate.execute({
      identity: humanIdentity,
      receipt_id: grounded.receiptId,
      decision: 'rejected',
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    const decidedReceipt = result.data?.receipt;
    if (!decidedReceipt) return;
    const decision = row(grounded.store, decidedReceipt.receipt_id);
    expect(decision.outcome.acceptance).toMatchObject({ status: 'rejected' });
    expect(decision.outcome.claim_level).toBe('grounded');
    expect(decision.human_interventions[0]).toMatchObject({ kind: 'rejection' });
    const verified = airVerify(decision, publicKey);
    expect(verified.status, verified.output).toBe(0);
  });

  it('keeps the accepted level honest when the candidate was only cited', async () => {
    const cited = await citedCase('otro');
    const result = await cited.module.useCases.decideCandidate.execute({
      identity: humanIdentity,
      receipt_id: cited.receiptId,
      decision: 'accepted',
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    const decidedReceipt = result.data?.receipt;
    if (!decidedReceipt) return;
    const decision = row(cited.store, decidedReceipt.receipt_id);
    expect(decision.outcome.acceptance).toMatchObject({ status: 'accepted' });
    expect(decision.outcome.claim_level).toBe('cited');
    const verified = airVerify(decision, publicKey);
    expect(verified.status, verified.output).toBe(0);
  });

  it('rejects non-human tokens, unknown receipts, noise and double decisions', async () => {
    const grounded = await groundedCase();

    const byAgent = await grounded.module.useCases.decideCandidate.execute({
      identity: {
        id: 'worker-1',
        type: 'agent',
        role: 'human',
      },
      receipt_id: grounded.receiptId,
      decision: 'accepted',
    });
    expect(byAgent.status).toBe(EProcessStatus.INVALID);
    if (byAgent.status === EProcessStatus.INVALID)
      expect(byAgent.issues?.[0]?.code).toBe('auth.forbidden');

    const unknown = await grounded.module.useCases.decideCandidate.execute({
      identity: humanIdentity,
      receipt_id: 'does-not-exist',
      decision: 'accepted',
    });
    expect(unknown.status).toBe(EProcessStatus.INVALID);
    if (unknown.status === EProcessStatus.INVALID)
      expect(unknown.issues?.[0]?.code).toBe('candidate.not_found');

    const first = await grounded.module.useCases.decideCandidate.execute({
      identity: humanIdentity,
      receipt_id: grounded.receiptId,
      decision: 'accepted',
    });
    expect(first.status).toBe(EProcessStatus.SUCCESS);
    const second = await grounded.module.useCases.decideCandidate.execute({
      identity: humanIdentity,
      receipt_id: grounded.receiptId,
      decision: 'accepted',
    });
    expect(second.status).toBe(EProcessStatus.INVALID);
    if (second.status === EProcessStatus.INVALID)
      expect(second.issues?.[0]?.code).toBe('candidate.already_decided');
  });
});

describe('receipt_get', () => {
  it('returns a stored receipt to the reader role', async () => {
    const grounded = await groundedCase();
    const result = await grounded.module.useCases.getReceipt.execute({
      identity: readerIdentity,
      receipt_id: grounded.receiptId,
    });
    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    expect(result.data?.receipt.receipt_id).toBe(grounded.receiptId);

    const denied = await grounded.module.useCases.getReceipt.execute({
      identity: workerIdentity,
      receipt_id: grounded.receiptId,
    });
    expect(denied.status).toBe(EProcessStatus.INVALID);
  });
});
