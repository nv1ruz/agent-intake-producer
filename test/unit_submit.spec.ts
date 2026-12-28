import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AirFeedRecord } from '@nv1ruz/agent-intake-receipt';
import {
  type AgentIntakeReceipt,
  createAgentIntakeKeyResolver,
  validateAgentIntakeReceipt,
  verifyAgentIntakeReceiptIntegrity,
} from '@nv1ruz/agent-intake-receipt';
import { beforeAll, describe, expect, it } from 'vitest';
import { createIntakeModule, type IntakeModule } from '../src/app/intake/composition-root.js';
import type {
  IUnitSubmitResultDto,
  IUnitSubmitResultInputDto,
} from '../src/app/intake/domain/dtos/index.js';
import type { IIdentityEntity } from '../src/app/intake/domain/entities/index.js';
import {
  openStore,
  type Store,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';
import { EProcessStatus, type IProcessResponse } from '../src/common/interfaces/index.js';
import { airVerify, makeSigner } from './helpers/air.js';

const ingestIdentity: IIdentityEntity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: IIdentityEntity = { id: 'worker-1', type: 'agent', role: 'worker' };

const { signer, publicKey } = makeSigner();

let store: Store;
let module: IntakeModule;
let lease: string;
let recordUids: string[];

function baseRecord(
  id: string,
  occurred_at: string,
  extra: Record<string, unknown> = {},
): AirFeedRecord {
  return {
    id,
    source: { system: 'discord', type: 'message', id: `src-${id}` },
    container: { system: 'discord', type: 'channel', id: 'soporte' },
    author: { type: 'human', id: 'discord:4711' },
    occurred_at,
    text: `text of ${id}`,
    ...extra,
  } as AirFeedRecord;
}

let submit: (
  identity: IIdentityEntity,
  input: { lease_token: string; result: IUnitSubmitResultInputDto },
) => Promise<IProcessResponse<IUnitSubmitResultDto>>;

beforeAll(async () => {
  store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-submit-')), 'store.sqlite'));
  module = createIntakeModule({
    store,
    signer,
    projects: [{ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'main' }],
  });
  const ingest = await module.useCases.ingestFeed.execute({
    identity: ingestIdentity,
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
  expect(ingest.status).toBe(EProcessStatus.SUCCESS);

  submit = (identity, input) =>
    module.useCases.submitUnit.execute({
      identity,
      lease_token: input.lease_token,
      result: input.result,
    });

  const unitTakeResult = await module.useCases.takeUnit.execute({
    identity: workerIdentity,
    lease_seconds: 600,
  });
  expect(unitTakeResult.status).toBe(EProcessStatus.SUCCESS);
  if (
    unitTakeResult.status !== EProcessStatus.SUCCESS ||
    !unitTakeResult.data?.lease_token ||
    !unitTakeResult.data.unit
  ) {
    throw new Error('unit_take failed in setup');
  }
  lease = unitTakeResult.data.lease_token;
  recordUids = unitTakeResult.data.unit.records.map((r) => r.uid);
});

function claimInput(
  excerpt: string,
  uid: string,
  statement = 'The weekly PDF report ships without dates.',
): { lease_token: string; result: IUnitSubmitResultInputDto } {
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

    expect(result.status).toBe(EProcessStatus.INVALID);
    if (result.status !== EProcessStatus.INVALID) return;
    expect(result.issues?.[0]?.code).toBe('evidence.excerpt_not_literal');
    expect(store.db.prepare('select count(*) as n from receipts').get()).toMatchObject({ n: 0 });
    expect(store.db.prepare('select status from units').get()).toMatchObject({ status: 'leased' });
  });

  it('rejects a record outside the unit and a bad lease', async () => {
    const notInUnit = await submit(workerIdentity, claimInput('me pasa lo mismo', 'not-a-uid'));
    expect(notInUnit.status).toBe(EProcessStatus.INVALID);
    if (notInUnit.status === EProcessStatus.INVALID)
      expect(notInUnit.issues?.[0]?.code).toBe('evidence.record_not_in_unit');

    const badLease = await submit(workerIdentity, {
      ...claimInput('me pasa lo mismo', recordUids[1] as string),
      lease_token: 'nope',
    });
    expect(badLease.status).toBe(EProcessStatus.INVALID);
    if (badLease.status === EProcessStatus.INVALID)
      expect(badLease.issues?.[0]?.code).toBe('lease.invalid');
  });

  it('emits a cited, signed receipt that passes air-verify --strict', async () => {
    const result = await submit(workerIdentity, claimInput('sin fechas', recordUids[0] as string));

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    expect(result.data?.receipts).toHaveLength(1);
    const emitted = result.data?.receipts[0];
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
      const freshModule = createIntakeModule({
        store: fresh,
        signer,
        projects: [{ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'main' }],
      });
      const ingest = await freshModule.useCases.ingestFeed.execute({
        identity: ingestIdentity,
        source: { system: 'discord', type: 'channel', id: 'soporte' },
        scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
        records: [
          baseRecord('q1', '2026-03-09T16:40:00Z', { text: 'che, como exporto un reporte a PDF?' }),
        ],
      });
      expect(ingest.status).toBe(EProcessStatus.SUCCESS);
      const taken = await freshModule.useCases.takeUnit.execute({ identity: workerIdentity });
      if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
        throw new Error('take failed');
      return { fresh, freshModule, leaseToken: taken.data.lease_token };
    })();

    const result = await setup.freshModule.useCases.submitUnit.execute({
      identity: workerIdentity,
      lease_token: setup.leaseToken,
      result: {
        disposition: 'noise',
        summary: 'Usage question answered in the thread; no work item warranted.',
        statement: 'A user asked how to export a report to PDF.',
        class: 'question',
      },
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    expect(result.data?.receipts).toHaveLength(1);
    const emittedNoise = result.data?.receipts[0];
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
    const freshModule = createIntakeModule({
      store: fresh,
      signer,
      projects: [{ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'main' }],
    });
    const ingest = await freshModule.useCases.ingestFeed.execute({
      identity: ingestIdentity,
      source: { system: 'discord', type: 'channel', id: 'soporte' },
      scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
      records: [
        baseRecord('n1', '2026-03-09T16:40:00Z', {
          text: 'el boton guardar no hace nada y el export no anda',
        }),
      ],
    });
    expect(ingest.status).toBe(EProcessStatus.SUCCESS);
    const taken = await freshModule.useCases.takeUnit.execute({ identity: workerIdentity });
    if (taken.status !== EProcessStatus.SUCCESS || !taken.data?.lease_token || !taken.data.unit)
      throw new Error('take failed');

    const record = taken.data.unit.records[0];
    if (!record) throw new Error('no record in unit');
    const uid = record.uid;
    const result = await freshModule.useCases.submitUnit.execute({
      identity: workerIdentity,
      lease_token: taken.data.lease_token,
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

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    expect(result.data?.receipts).toHaveLength(2);
    expect(new Set(result.data?.receipts.map((r) => r.receipt_id)).size).toBe(2);
    for (const emitted of result.data?.receipts ?? []) {
      const receipt = await storedReceipt(emitted.receipt_id, fresh);
      const verified = airVerify(receipt, publicKey);
      expect(verified.status, verified.output).toBe(0);
    }
  });

  it('forbids identities outside the worker role', async () => {
    const result = await submit(ingestIdentity, claimInput('sin fechas', recordUids[0] as string));
    expect(result.status).toBe(EProcessStatus.INVALID);
    if (result.status !== EProcessStatus.INVALID) return;
    expect(result.issues?.[0]?.code).toBe('auth.forbidden');
  });
});
