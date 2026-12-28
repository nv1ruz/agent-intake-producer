import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AirFeedDocument } from '@nv1ruz/agent-intake-receipt';
import {
  validateAirFeedDocument,
  verifyAirFeedCommitment,
} from '@nv1ruz/agent-intake-receipt/feed';
import { describe, expect, it } from 'vitest';
import type { Identity } from '../src/auth.js';
import { openStore, type Store } from '../src/store/db.js';
import { feedIngest } from '../src/tools/feed_ingest.js';

const FIXTURE_FEED = fileURLToPath(
  new URL(
    '../node_modules/@nv1ruz/agent-intake-receipt/fixtures/feed-discord-2026-03-09.json',
    import.meta.url,
  ),
);

const fixtureFeed = JSON.parse(readFileSync(FIXTURE_FEED, 'utf8')) as AirFeedDocument;

const ingestIdentity: Identity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: Identity = { id: 'worker-1', type: 'agent', role: 'worker' };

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
    const result = await feedIngest(store, ingestIdentity, input());

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.accepted).toBe(2);
    expect(result.duplicated).toBe(0);
    expect(result.record_count).toBe(2);
    expect(result.root).toBe(fixtureFeed.commitment.root);

    const row = store.db
      .prepare('select document_json from batches where id = ?')
      .get(result.batch_id) as {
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
    const first = await feedIngest(store, ingestIdentity, input());
    const second = await feedIngest(store, ingestIdentity, input());

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    expect(second.accepted).toBe(0);
    expect(second.duplicated).toBe(2);
    expect(second.batch_id).toBeNull();
    expect(count(store, 'batches')).toBe(1);
    expect(count(store, 'records')).toBe(2);
  });

  it('counts a repeated source record inside the same call as duplicated', async () => {
    const store = tempStore();
    const records = fixtureFeed.records;
    const result = await feedIngest(store, ingestIdentity, {
      source: fixtureFeed.source,
      scope: fixtureFeed.scope,
      records: [records[0], { ...records[0], id: 'm1-copy' }],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.accepted).toBe(1);
    expect(result.duplicated).toBe(1);
    expect(count(store, 'records')).toBe(1);
  });

  it('rejects records that break the feed contract without writing state', async () => {
    const store = tempStore();
    const { text: _text, ...withoutText } = fixtureFeed.records[0] as unknown as Record<
      string,
      unknown
    >;
    const result = await feedIngest(store, ingestIdentity, {
      source: fixtureFeed.source,
      records: [withoutText],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues[0]?.path?.startsWith('/records/0')).toBe(true);
    expect(count(store, 'batches')).toBe(0);
    expect(count(store, 'records')).toBe(0);
  });

  it('forbids identities outside the ingest role', async () => {
    const store = tempStore();
    const result = await feedIngest(store, workerIdentity, input());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.code).toBe('auth.forbidden');
    expect(count(store, 'batches')).toBe(0);
  });
});
