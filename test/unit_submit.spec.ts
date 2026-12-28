import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type AgentIntakeReceipt,
  createAgentIntakeKeyResolver,
  validateAgentIntakeReceipt,
  verifyAgentIntakeReceiptIntegrity,
} from '@nv1ruz/agent-intake-receipt';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '../src/auth.js';
import { openStore, type Store } from '../src/store/db.js';
import { feedIngest } from '../src/tools/feed_ingest.js';
import { createUnitSubmit } from '../src/tools/unit_submit.js';
import { unitTake } from '../src/tools/unit_take.js';
import { airVerify, makeSigner } from './helpers/air.js';

const ingestIdentity: Identity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: Identity = { id: 'worker-1', type: 'agent', role: 'worker' };

const { signer, publicKey } = makeSigner();

let store: Store;
let unitTakeResult: Awaited<ReturnType<typeof unitTake>>;
let lease: string;
let recordUids: string[];

function baseRecord(id: string, occurred_at: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    source: { system: 'discord', type: 'message', id: `src-${id}` },
    container: { system: 'discord', type: 'channel', id: 'soporte' },
    author: { type: 'human', id: 'discord:4711' },
    occurred_at,
    text: `text of ${id}`,
    ...extra,
  };
}

let submit: ReturnType<typeof createUnitSubmit>;

beforeAll(async () => {
  store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-submit-')), 'store.sqlite'));
  store.db
    .prepare('insert into projects (id, repo, branch, created_at) values (?, ?, ?, ?)')
    .run('nv1-ai', '/repos/nv1-ai', 'main', new Date().toISOString());

  const ingest = await feedIngest(store, ingestIdentity, {
    source: { system: 'discord', type: 'channel', id: 'soporte' },
    scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
    records: [
      baseRecord('m1', '2026-03-09T14:31:00Z', {
        text: 'cuando exporto el reporte semanal a PDF me sale sin fechas',
      }),
      baseRecord('m2', '2026-03-09T15:02:00Z', {
        author: { type: 'human', id: 'discord:4712' },
        text: 'me pasa lo mismo con el de marzo',
        links: { reply_to: 'm1' },
      }),
    ],
  });
  expect(ingest.ok).toBe(true);

  submit = createUnitSubmit(store, signer);

  unitTakeResult = await unitTake(store, workerIdentity, { lease_seconds: 600 });
  expect(unitTakeResult.ok).toBe(true);
  if (!unitTakeResult.ok || !unitTakeResult.lease_token || !unitTakeResult.unit) {
    throw new Error('unit_take failed in setup');
  }
  lease = unitTakeResult.lease_token;
  recordUids = unitTakeResult.unit.records.map((r) => r.uid);
});

function claimInput(
  excerpt: string,
  uid: string,
  statement = 'The weekly PDF report ships without dates.',
) {
  return {
    lease_token: lease,
    result: {
      claims: [
        {
          statement,
          class: 'bug',
          evidence: [{ record_uid: uid, excerpt }],
          verdict: 'located',
          findings: [
            {
              ref: { system: 'git', type: 'file', id: 'src/reports/pdf.ts', version: 'a1b2c3d4' },
              note: 'The renderer drops the date header when the report is weekly.',
            },
          ],
        },
      ],
    },
  };
}

async function storedReceipt(
  receiptId: string,
  source: Store = store,
): Promise<AgentIntakeReceipt> {
  const row = source.db
    .prepare('select receipt_json from receipts where receipt_id = ?')
    .get(receiptId) as { receipt_json: string };
  return JSON.parse(row.receipt_json) as AgentIntakeReceipt;
}

describe('unit_submit', () => {
  it('rejects a non-literal excerpt without emitting or closing the unit', async () => {
    const result = await submit(
      workerIdentity,
      claimInput('no esta en el mensaje', recordUids[0] as string),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.code).toBe('evidence.excerpt_not_literal');
    expect(store.db.prepare('select count(*) as n from receipts').get()).toMatchObject({ n: 0 });
    expect(store.db.prepare('select status from units').get()).toMatchObject({ status: 'leased' });
  });

  it('rejects a record outside the unit and a bad lease', async () => {
    const notInUnit = await submit(workerIdentity, claimInput('me pasa lo mismo', 'not-a-uid'));
    expect(notInUnit.ok).toBe(false);
    if (!notInUnit.ok) expect(notInUnit.issues[0]?.code).toBe('evidence.record_not_in_unit');

    const badLease = await submit(workerIdentity, {
      ...claimInput('me pasa lo mismo', recordUids[1] as string),
      lease_token: 'nope',
    });
    expect(badLease.ok).toBe(false);
    if (!badLease.ok) expect(badLease.issues[0]?.code).toBe('lease.invalid');
  });

  it('emits a cited, signed receipt that passes air-verify --strict', async () => {
    const result = await submit(workerIdentity, claimInput('sin fechas', recordUids[0] as string));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.receipts).toHaveLength(1);
    const emitted = result.receipts[0];
    if (!emitted) return;
    expect(emitted.claim_level).toBe('cited');

    const receipt = await storedReceipt(emitted.receipt_id);
    expect(validateAgentIntakeReceipt(receipt).ok).toBe(true);
    expect(receipt.actor).toMatchObject({ type: 'agent', id: 'worker-1' });
    expect(receipt.claim).toMatchObject({
      statement: 'The weekly PDF report ships without dates.',
      class: 'bug',
    });
    expect(receipt.evidence[0]).toMatchObject({
      excerpt: 'sin fechas',
      origin: 'human_attestation',
      observed_at: '2026-03-09T14:31:00Z',
    });
    expect(receipt.investigation).toMatchObject({ verdict: 'located' });
    expect(receipt.investigation.findings[0]?.ref).toMatchObject({
      system: 'git',
      type: 'file',
      id: 'src/reports/pdf.ts',
      version: 'a1b2c3d4',
    });
    expect(receipt.outcome).toMatchObject({ disposition: 'candidate', claim_level: 'cited' });

    const batch = store.db.prepare('select feed_id, root from batches').get() as {
      feed_id: string;
      root: string;
    };
    expect(receipt.lineage.feed_commitments?.[0]).toMatchObject({
      feed_id: batch.feed_id,
      root: batch.root,
      algorithm: 'sha256',
      construction: 'air-feed-merkle/v1',
      record_count: 2,
    });
    expect(receipt.timestamps.started_at <= receipt.timestamps.completed_at).toBe(true);
    expect(receipt.timestamps.completed_at <= receipt.timestamps.issued_at).toBe(true);

    const integrity = await verifyAgentIntakeReceiptIntegrity(receipt, {
      resolve_public_key: createAgentIntakeKeyResolver({ keys: { 'test-key-1': publicKey } }),
    });
    expect(integrity.content_hash.state).toBe('verified');
    expect(integrity.signatures[0]?.cryptographic_state).toBe('verified');

    const verified = airVerify(receipt, publicKey);
    expect(verified.status, verified.output).toBe(0);

    expect(store.db.prepare('select status from units').get()).toMatchObject({ status: 'done' });
  });

  it('emits a noise receipt for a unit with no actionable claim', async () => {
    const setup = await (async () => {
      const fresh = openStore(join(mkdtempSync(join(tmpdir(), 'producer-noise-')), 'store.sqlite'));
      const ingest = await feedIngest(fresh, ingestIdentity, {
        source: { system: 'discord', type: 'channel', id: 'soporte' },
        scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
        records: [
          baseRecord('q1', '2026-03-09T16:40:00Z', { text: 'che, como exporto un reporte a PDF?' }),
        ],
      });
      expect(ingest.ok).toBe(true);
      const taken = await unitTake(fresh, workerIdentity, {});
      if (!taken.ok || !taken.lease_token || !taken.unit) throw new Error('take failed');
      return { fresh, taken };
    })();

    const noiseSubmit = createUnitSubmit(setup.fresh, signer);
    const result = await noiseSubmit(workerIdentity, {
      lease_token: setup.taken.lease_token,
      result: {
        disposition: 'noise',
        summary: 'Usage question answered in the thread; no work item warranted.',
        statement: 'A user asked how to export a report to PDF.',
        class: 'question',
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.receipts).toHaveLength(1);
    const emittedNoise = result.receipts[0];
    if (!emittedNoise) return;
    const receipt = await storedReceipt(emittedNoise.receipt_id, setup.fresh);
    expect(receipt.outcome).toMatchObject({ disposition: 'noise' });
    expect(receipt.evidence).toHaveLength(1);
    expect(receipt.evidence[0]?.excerpt).toBe('che, como exporto un reporte a PDF?');
    const verified = airVerify(receipt, publicKey);
    expect(verified.status, verified.output).toBe(0);
  });

  it('emits one receipt per claim', async () => {
    const fresh = openStore(join(mkdtempSync(join(tmpdir(), 'producer-multi-')), 'store.sqlite'));
    const ingest = await feedIngest(fresh, ingestIdentity, {
      source: { system: 'discord', type: 'channel', id: 'soporte' },
      scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
      records: [
        baseRecord('n1', '2026-03-09T16:40:00Z', {
          text: 'el boton guardar no hace nada y el export no anda',
        }),
      ],
    });
    expect(ingest.ok).toBe(true);
    const taken = await unitTake(fresh, workerIdentity, {});
    if (!taken.ok || !taken.lease_token || !taken.unit) throw new Error('take failed');

    const multi = createUnitSubmit(fresh, signer);
    const record = taken.unit.records[0];
    if (!record) throw new Error('no record in unit');
    const uid = record.uid;
    const result = await multi(workerIdentity, {
      lease_token: taken.lease_token,
      result: {
        claims: [
          {
            statement: 'The save button does nothing.',
            class: 'bug',
            evidence: [{ record_uid: uid, excerpt: 'el boton guardar no hace nada' }],
            verdict: 'absent',
            findings: [],
          },
          {
            statement: 'The export does not work.',
            class: 'bug',
            evidence: [{ record_uid: uid, excerpt: 'el export no anda' }],
            verdict: 'absent',
            findings: [],
          },
        ],
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.receipts).toHaveLength(2);
    expect(new Set(result.receipts.map((r) => r.receipt_id)).size).toBe(2);
    for (const emitted of result.receipts) {
      const receipt = await storedReceipt(emitted.receipt_id, fresh);
      const verified = airVerify(receipt, publicKey);
      expect(verified.status, verified.output).toBe(0);
    }
  });

  it('forbids identities outside the worker role', async () => {
    const result = await submit(ingestIdentity, claimInput('sin fechas', recordUids[0] as string));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.code).toBe('auth.forbidden');
  });
});
