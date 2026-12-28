import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AgentIntakeReceipt, validateAgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import { beforeAll, describe, expect, it } from 'vitest';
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

let store: Store;
let module: IntakeModule;

beforeAll(() => {
  store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-dedupe-')), 'store.sqlite'));
  module = createIntakeModule({ store, signer });
});

function receiptOf(receiptId: string): AgentIntakeReceipt {
  const row = store.db
    .prepare('select receipt_json from receipts where receipt_id = ?')
    .get(receiptId) as { receipt_json: string };
  return JSON.parse(row.receipt_json) as AgentIntakeReceipt;
}

async function newClaim(input: {
  statement: string;
  sourceId: string;
  text: string;
  excerpt: string;
  author?: string;
  project?: string;
}): Promise<string> {
  const project = input.project ?? 'nv1-ai';
  const ingested = await module.useCases.ingestFeed.execute({
    identity: ingestIdentity,
    source: { system: 'discord', type: 'channel', id: 'soporte' },
    scope: { project: { system: 'git', type: 'repository', id: project } },
    records: [
      {
        id: input.sourceId,
        source: { system: 'discord', type: 'message', id: input.sourceId },
        container: { system: 'discord', type: 'channel', id: 'soporte' },
        author: { type: 'human', id: input.author ?? 'discord:4711' },
        occurred_at: '2026-03-09T14:31:00Z',
        text: input.text,
      },
    ],
  });
  if (ingested.status !== EProcessStatus.SUCCESS) throw new Error('ingest failed');
  const taken = await module.useCases.takeUnit.execute({
    identity: workerIdentity,
    project,
  });
  if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
    throw new Error('take failed');
  const uid = taken.data.unit.records[0]?.uid;
  if (!uid) throw new Error('no record');
  const submitted = await module.useCases.submitUnit.execute({
    identity: workerIdentity,
    lease_token: taken.data.lease_token,
    result: {
      claims: [
        {
          statement: input.statement,
          class: 'bug',
          evidence: [{ record_uid: uid, excerpt: input.excerpt }],
          verdict: 'unclear',
          findings: [],
        },
      ],
    },
  });
  if (submitted.status !== EProcessStatus.SUCCESS)
    throw new Error(`submit failed: ${JSON.stringify(submitted.issues)}`);
  const receiptId = submitted.data?.receipts[0]?.receipt_id;
  if (!receiptId) throw new Error('no receipt');
  return receiptId;
}

async function resubmitSameRecord(
  statement: string,
  recordUid: string,
  excerpt: string,
  project = 'nv1-ai',
): Promise<string> {
  const now = new Date().toISOString();
  const unitId = randomUUID();
  store.db
    .prepare(
      "insert into units (id, project_id, container_key, status, created_at, updated_at) values (?, ?, null, 'pending', ?, ?)",
    )
    .run(unitId, project, now, now);
  store.db
    .prepare('insert into unit_records (unit_id, record_uid) values (?, ?)')
    .run(unitId, recordUid);

  const taken = await module.useCases.takeUnit.execute({ identity: workerIdentity, project });
  if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
    throw new Error('take failed');
  const submitted = await module.useCases.submitUnit.execute({
    identity: workerIdentity,
    lease_token: taken.data.lease_token,
    result: {
      claims: [
        {
          statement,
          class: 'bug',
          evidence: [{ record_uid: recordUid, excerpt }],
          verdict: 'unclear',
          findings: [],
        },
      ],
    },
  });
  if (submitted.status !== EProcessStatus.SUCCESS)
    throw new Error(`submit failed: ${JSON.stringify(submitted.issues)}`);
  const receiptId = submitted.data?.receipts[0]?.receipt_id;
  if (!receiptId) throw new Error('no receipt');
  return receiptId;
}

describe('candidate dedupe', () => {
  it('records a second mention of an open candidate as a duplicate receipt', async () => {
    const first = await newClaim({
      statement: 'The report ships without dates.',
      sourceId: 'src-a1',
      text: 'el reporte sale sin fechas',
      excerpt: 'sale sin fechas',
      author: 'discord:4711',
    });
    const second = await newClaim({
      statement: 'the report ships without dates!',
      sourceId: 'src-a2',
      text: 'otra vez sale sin fechas che',
      excerpt: 'sale sin fechas',
      author: 'discord:4712',
    });

    const duplicate = receiptOf(second);
    expect(duplicate.outcome.disposition).toBe('duplicate');
    expect(duplicate.outcome.claim_level).toBeUndefined();
    expect(duplicate.investigation.related[0]).toMatchObject({
      relationship: 'duplicate_of',
      ref: { system: 'air', type: 'agent-intake-receipt', id: first },
    });
    expect(validateAgentIntakeReceipt(duplicate).ok).toBe(true);
    const verified = airVerify(duplicate, publicKey);
    expect(verified.status, verified.output).toBe(0);
    expect(duplicate.evidence[0]?.excerpt).toBe('sale sin fechas');

    const listed = await module.useCases.listCandidates.execute({ identity: readerIdentity });
    expect(listed.status).toBe(EProcessStatus.SUCCESS);
    if (listed.status !== EProcessStatus.SUCCESS) return;
    const candidate = listed.data?.candidates.find((item) => item.receipt_id === first);
    expect(candidate).toMatchObject({ mentions: 2, claim_level: 'cited' });
    expect(candidate?.evidence).toHaveLength(2);
  });

  it('reopens a dismissed candidate only when the new mention cites new evidence', async () => {
    const first = await newClaim({
      statement: 'The CSV export loses accents.',
      sourceId: 'src-b1',
      text: 'el export a csv pierde las tildes',
      excerpt: 'pierde las tildes',
      author: 'discord:4800',
    });
    const recordUid = (
      store.db.prepare('select r.uid from records r where r.record_id = ?').get('src-b1') as {
        uid: string;
      }
    ).uid;

    const decided = await module.useCases.decideCandidate.execute({
      identity: humanIdentity,
      receipt_id: first,
      decision: 'rejected',
    });
    expect(decided.status).toBe(EProcessStatus.SUCCESS);

    const stillDismissed = await resubmitSameRecord(
      'The CSV export loses accents.',
      recordUid,
      'pierde las tildes',
    );
    const suppressed = receiptOf(stillDismissed);
    expect(suppressed.outcome.disposition).toBe('duplicate');
    expect(suppressed.investigation.related[0]).toMatchObject({
      relationship: 'duplicate_of',
      ref: { id: first },
    });
    const verifiedSuppressed = airVerify(suppressed, publicKey);
    expect(verifiedSuppressed.status, verifiedSuppressed.output).toBe(0);

    const afterSuppression = await module.useCases.listCandidates.execute({
      identity: readerIdentity,
    });
    if (afterSuppression.status !== EProcessStatus.SUCCESS) return;
    expect(
      afterSuppression.data?.candidates.find((item) => item.title.includes('CSV')),
    ).toBeUndefined();

    const reopened = await newClaim({
      statement: 'The CSV export loses accents.',
      sourceId: 'src-b2',
      text: 'yo tambien note que el csv pierde las tildes',
      excerpt: 'pierde las tildes',
      author: 'discord:4801',
    });
    const reopenedReceipt = receiptOf(reopened);
    expect(reopenedReceipt.outcome.disposition).toBe('candidate');
    expect(reopenedReceipt.outcome.claim_level).toBe('cited');
    expect(reopenedReceipt.lineage.references[0]).toMatchObject({
      relationship: 'resurfaced',
      ref: { system: 'air', type: 'agent-intake-receipt', id: first },
    });
    const verifiedReopened = airVerify(reopenedReceipt, publicKey);
    expect(verifiedReopened.status, verifiedReopened.output).toBe(0);

    const listed = await module.useCases.listCandidates.execute({ identity: readerIdentity });
    if (listed.status !== EProcessStatus.SUCCESS) return;
    expect(listed.data?.candidates.find((item) => item.receipt_id === reopened)).toMatchObject({
      mentions: 1,
      claim_level: 'cited',
    });
  });

  it('keeps an accepted candidate closed for further mentions', async () => {
    const first = await newClaim({
      statement: 'The login page ignores dark mode.',
      sourceId: 'src-c1',
      text: 'el login ignora el modo oscuro',
      excerpt: 'ignora el modo oscuro',
    });
    const decided = await module.useCases.decideCandidate.execute({
      identity: humanIdentity,
      receipt_id: first,
      decision: 'accepted',
    });
    expect(decided.status).toBe(EProcessStatus.SUCCESS);

    const again = await newClaim({
      statement: 'The login page ignores dark mode.',
      sourceId: 'src-c2',
      text: 'sigue sin modo oscuro el login',
      excerpt: 'modo oscuro',
    });
    const duplicate = receiptOf(again);
    expect(duplicate.outcome.disposition).toBe('duplicate');
    expect(duplicate.investigation.related[0]).toMatchObject({
      relationship: 'duplicate_of',
      ref: { id: first },
    });

    const listed = await module.useCases.listCandidates.execute({ identity: readerIdentity });
    if (listed.status !== EProcessStatus.SUCCESS) return;
    expect(listed.data?.candidates.find((item) => item.title.includes('login'))).toBeUndefined();
  });

  it('keeps the same statement in two projects as separate candidates', async () => {
    const a = await newClaim({
      statement: 'Sidebar overflows on small screens.',
      sourceId: 'src-d1',
      text: 'el sidebar se desborda en pantallas chicas',
      excerpt: 'se desborda',
      project: 'nv1-ai',
    });
    const b = await newClaim({
      statement: 'Sidebar overflows on small screens.',
      sourceId: 'src-d2',
      text: 'el sidebar se desborda en pantallas chicas',
      excerpt: 'se desborda',
      project: 'otro',
    });
    const first = receiptOf(a);
    const second = receiptOf(b);
    expect(first.outcome.disposition).toBe('candidate');
    expect(second.outcome.disposition).toBe('candidate');
  });
});
