import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AirFeedDocument, AirFeedRecord } from '@nv1ruz/agent-intake-receipt';
import {
  validateAirFeedDocument,
  verifyAirFeedCommitment,
} from '@nv1ruz/agent-intake-receipt/feed';
import { describe, expect, it } from 'vitest';
import { createIntakeModule } from '../src/app/intake/composition-root.js';
import type { IFeedIngestPayloadDto } from '../src/app/intake/domain/dtos/index.js';
import type { IIdentityEntity } from '../src/app/intake/domain/entities/index.js';
import {
  openStore,
  type Store,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';
import { EProcessStatus } from '../src/common/interfaces/index.js';

const FIXTURE_FEED = fileURLToPath(
  new URL(
    '../node_modules/@nv1ruz/agent-intake-receipt/fixtures/feed-discord-2026-03-09.json',
    import.meta.url,
  ),
);

const fixtureFeed = JSON.parse(readFileSync(FIXTURE_FEED, 'utf8')) as AirFeedDocument;

const ingestIdentity: IIdentityEntity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: IIdentityEntity = { id: 'worker-1', type: 'agent', role: 'worker' };

function payloadFor(identity: IIdentityEntity): IFeedIngestPayloadDto {
  return {
    identity,
    ...(input() as unknown as Omit<IFeedIngestPayloadDto, 'identity'>),
  };
}

function tempStore(): Store {
  return openStore(join(mkdtempSync(join(tmpdir(), 'producer-feed-')), 'store.sqlite'));
}

function input(): { source: unknown; scope: unknown; records: unknown[] } {
  return { source: fixtureFeed.source, scope: fixtureFeed.scope, records: fixtureFeed.records };
}

function count(store: Store, table: string): number {
  const row = store.db.prepare(`select count(*) as n from ${table}`).get() as { n: number };
  return row.n;
}

describe('feed_ingest', () => {
  it('stores a batch that validates and whose root matches the contract fixture', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    const result = await module.useCases.ingestFeed.execute(payloadFor(ingestIdentity));

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    const data = result.data;
    if (!data) return;

    expect(data.accepted).toBe(2);
    expect(data.duplicated).toBe(0);
    expect(data.record_count).toBe(2);
    expect(data.root).toBe(fixtureFeed.commitment.root);

    const row = store.db
      .prepare('select document_json from batches where id = ?')
      .get(data.batch_id) as {
      document_json: string;
    };
    const document = JSON.parse(row.document_json) as AirFeedDocument;

    expect(validateAirFeedDocument(document).ok).toBe(true);
    expect(await verifyAirFeedCommitment(document)).toBe(true);
    expect(document.record_count).toBe(2);
    expect(document.window).toEqual({
      from: '2026-03-09T14:31:00.000Z',
      to: '2026-03-09T15:02:00.000Z',
    });
    expect(count(store, 'records')).toBe(2);
  });

  it('is idempotent by record source identity', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    const payload = payloadFor(ingestIdentity);
    const first = await module.useCases.ingestFeed.execute(payload);
    const second = await module.useCases.ingestFeed.execute(payload);

    expect(first.status).toBe(EProcessStatus.SUCCESS);
    expect(second.status).toBe(EProcessStatus.SUCCESS);
    if (second.status !== EProcessStatus.SUCCESS) return;
    const data = second.data;
    if (!data) return;

    expect(data.accepted).toBe(0);
    expect(data.duplicated).toBe(2);
    expect(data.batch_id).toBeNull();
    expect(count(store, 'batches')).toBe(1);
    expect(count(store, 'records')).toBe(2);
  });

  it('counts a repeated source record inside the same call as duplicated', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    const first = fixtureFeed.records[0];
    if (!first) throw new Error('fixture feed has no records');
    const result = await module.useCases.ingestFeed.execute({
      identity: ingestIdentity,
      source: fixtureFeed.source,
      scope: fixtureFeed.scope,
      records: [first, { ...first, id: 'm1-copy' }],
    });

    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    const data = result.data;
    if (!data) return;
    expect(data.accepted).toBe(1);
    expect(data.duplicated).toBe(1);
    expect(count(store, 'records')).toBe(1);
  });

  it('rejects records that break the feed contract without writing state', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    const { text: _text, ...withoutText } = fixtureFeed.records[0] as unknown as Record<
      string,
      unknown
    >;
    const result = await module.useCases.ingestFeed.execute({
      identity: ingestIdentity,
      source: fixtureFeed.source,
      records: [withoutText] as unknown as AirFeedRecord[],
    });

    expect(result.status).toBe(EProcessStatus.INVALID);
    if (result.status !== EProcessStatus.INVALID) return;
    const issues = result.issues ?? [];
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]?.path?.startsWith('/records/0')).toBe(true);
    expect(count(store, 'batches')).toBe(0);
    expect(count(store, 'records')).toBe(0);
  });

  it('forbids identities outside the ingest role', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    const result = await module.useCases.ingestFeed.execute(payloadFor(workerIdentity));

    expect(result.status).toBe(EProcessStatus.INVALID);
    if (result.status !== EProcessStatus.INVALID) return;
    expect(result.issues?.[0]?.code).toBe('auth.forbidden');
    expect(count(store, 'batches')).toBe(0);
  });
});
