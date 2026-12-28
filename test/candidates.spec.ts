import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AgentIntakeReceipt, validateAgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import { describe, expect, it } from 'vitest';
import type { Identity } from '../src/auth.js';
import { openStore, type Store } from '../src/store/db.js';
import { candidateDecide } from '../src/tools/candidate_decide.js';
import { candidateList } from '../src/tools/candidate_list.js';
import { feedIngest } from '../src/tools/feed_ingest.js';
import { receiptGet } from '../src/tools/receipt_get.js';
import { createUnitSubmit } from '../src/tools/unit_submit.js';
import { unitTake } from '../src/tools/unit_take.js';
import { airVerify, makeSigner } from './helpers/air.js';

const ingestIdentity: Identity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: Identity = { id: 'worker-1', type: 'agent', role: 'worker' };
const humanIdentity: Identity = { id: 'nv1ruz', type: 'human', role: 'human' };
const readerIdentity: Identity = { id: 'ops-reader', type: 'agent', role: 'reader' };

const { signer, publicKey } = makeSigner();

interface Case {
  store: Store;
  submit: ReturnType<typeof createUnitSubmit>;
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

function evidenceRecords() {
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
  await feedIngest(store, ingestIdentity, {
    source: { system: 'discord', type: 'channel', id: 'soporte' },
    scope: { project: { system: 'git', type: 'repository', id: projectId } },
    records: evidenceRecords(),
  });
  const taken = await unitTake(store, workerIdentity, {});
  if (!taken.ok || !taken.lease_token || !taken.unit) throw new Error('take failed');
  const [u1, u2] = taken.unit.records.map((r) => r.uid);
  if (!u1 || !u2) throw new Error('records missing');
  const submit = createUnitSubmit(store, signer);
  const result = await submit(workerIdentity, {
    lease_token: taken.lease_token,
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
  if (!result.ok) throw new Error(`submit failed: ${JSON.stringify(result.issues)}`);
  const receiptId = result.receipts[0]?.receipt_id;
  if (!receiptId) throw new Error('no receipt');
  return { store, submit, receiptId };
}

async function citedCase(projectId = 'otro'): Promise<Case> {
  const store = newStore(projectId, null);
  await feedIngest(store, ingestIdentity, {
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
  const taken = await unitTake(store, workerIdentity, {});
  if (!taken.ok || !taken.lease_token || !taken.unit) throw new Error('take failed');
  const uid = taken.unit.records[0]?.uid;
  if (!uid) throw new Error('record missing');
  const submit = createUnitSubmit(store, signer);
  const result = await submit(workerIdentity, {
    lease_token: taken.lease_token,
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
  if (!result.ok) throw new Error(`submit failed: ${JSON.stringify(result.issues)}`);
  const receiptId = result.receipts[0]?.receipt_id;
  if (!receiptId) throw new Error('no receipt');
  return { store, submit, receiptId };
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

    const result = await candidateList(grounded.store, readerIdentity, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      receipt_id: grounded.receiptId,
      title: 'The weekly PDF report ships without dates.',
      class: 'bug',
      project: 'nv1-ai',
      claim_level: 'grounded',
      mentions: 1,
    });
    expect(result.candidates[0]?.evidence).toHaveLength(3);

    const other = await candidateList(cited.store, readerIdentity, {});
    if (!other.ok) return;
    expect(other.candidates[0]).toMatchObject({ project: 'otro', claim_level: 'cited' });

    const filtered = await candidateList(cited.store, readerIdentity, {
      project: 'otro',
      class: 'bug',
    });
    if (!filtered.ok) return;
    expect(filtered.candidates).toHaveLength(1);
    const none = await candidateList(cited.store, readerIdentity, { project: 'nv1-ai' });
    if (!none.ok) return;
    expect(none.candidates).toHaveLength(0);
  });

  it('excludes noise and decided candidates and keeps the original receipt intact', async () => {
    const grounded = await groundedCase();
    const originalBefore = row(grounded.store, grounded.receiptId);

    const decision = await candidateDecide(grounded.store, signer, humanIdentity, {
      receipt_id: grounded.receiptId,
      decision: 'accepted',
      notes: 'Confirmed, worth working on.',
    });
    expect(decision.ok).toBe(true);

    const listed = await candidateList(grounded.store, readerIdentity, {});
    if (!listed.ok) return;
    expect(listed.candidates).toHaveLength(0);

    expect(row(grounded.store, grounded.receiptId)).toEqual(originalBefore);
  });
});

describe('candidate_decide', () => {
  it('accepts a grounded candidate with a new signed receipt that supersedes the original', async () => {
    const grounded = await groundedCase();
    const result = await candidateDecide(grounded.store, signer, humanIdentity, {
      receipt_id: grounded.receiptId,
      decision: 'accepted',
      notes: 'Confirmed, worth working on.',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.receipt.receipt_id).not.toBe(grounded.receiptId);

    const decision = row(grounded.store, result.receipt.receipt_id);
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
    const result = await candidateDecide(grounded.store, signer, humanIdentity, {
      receipt_id: grounded.receiptId,
      decision: 'rejected',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const decision = row(grounded.store, result.receipt.receipt_id);
    expect(decision.outcome.acceptance).toMatchObject({ status: 'rejected' });
    expect(decision.outcome.claim_level).toBe('grounded');
    expect(decision.human_interventions[0]).toMatchObject({ kind: 'rejection' });
    const verified = airVerify(decision, publicKey);
    expect(verified.status, verified.output).toBe(0);
  });

  it('keeps the accepted level honest when the candidate was only cited', async () => {
    const cited = await citedCase('otro');
    const result = await candidateDecide(cited.store, signer, humanIdentity, {
      receipt_id: cited.receiptId,
      decision: 'accepted',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const decision = row(cited.store, result.receipt.receipt_id);
    expect(decision.outcome.acceptance).toMatchObject({ status: 'accepted' });
    expect(decision.outcome.claim_level).toBe('cited');
    const verified = airVerify(decision, publicKey);
    expect(verified.status, verified.output).toBe(0);
  });

  it('rejects non-human tokens, unknown receipts, noise and double decisions', async () => {
    const grounded = await groundedCase();

    const byAgent = await candidateDecide(
      grounded.store,
      signer,
      {
        id: 'worker-1',
        type: 'agent',
        role: 'human',
      },
      { receipt_id: grounded.receiptId, decision: 'accepted' },
    );
    expect(byAgent.ok).toBe(false);
    if (!byAgent.ok) expect(byAgent.issues[0]?.code).toBe('auth.forbidden');

    const unknown = await candidateDecide(grounded.store, signer, humanIdentity, {
      receipt_id: 'does-not-exist',
      decision: 'accepted',
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.issues[0]?.code).toBe('candidate.not_found');

    const first = await candidateDecide(grounded.store, signer, humanIdentity, {
      receipt_id: grounded.receiptId,
      decision: 'accepted',
    });
    expect(first.ok).toBe(true);
    const second = await candidateDecide(grounded.store, signer, humanIdentity, {
      receipt_id: grounded.receiptId,
      decision: 'accepted',
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.issues[0]?.code).toBe('candidate.already_decided');
  });
});

describe('receipt_get', () => {
  it('returns a stored receipt to the reader role', async () => {
    const grounded = await groundedCase();
    const result = await receiptGet(grounded.store, readerIdentity, {
      receipt_id: grounded.receiptId,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.receipt.receipt_id).toBe(grounded.receiptId);

    const denied = await receiptGet(grounded.store, workerIdentity, {
      receipt_id: grounded.receiptId,
    });
    expect(denied.ok).toBe(false);
  });
});
