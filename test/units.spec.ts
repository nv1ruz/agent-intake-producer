import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Identity } from '../src/auth.js';
import { openStore, type Store } from '../src/store/db.js';
import { feedIngest } from '../src/tools/feed_ingest.js';
import { unitTake } from '../src/tools/unit_take.js';

const ingestIdentity: Identity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: Identity = { id: 'worker-1', type: 'agent', role: 'worker' };

function tempStore(): Store {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-units-')), 'store.sqlite'));
  const now = new Date().toISOString();
  store.db
    .prepare('insert into projects (id, repo, branch, created_at) values (?, ?, ?, ?)')
    .run('nv1-ai', '/repos/nv1-ai', 'main', now);
  store.db
    .prepare('insert into projects (id, repo, branch, created_at) values (?, ?, ?, ?)')
    .run('other', '/repos/other', 'main', now);
  return store;
}

function record(id: string, occurred_at: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    source: { system: 'discord', type: 'message', id: `src-${id}` },
    container: { system: 'discord', type: 'channel', id: 'soporte' },
    occurred_at,
    text: `text ${id}`,
    ...extra,
  };
}

function ingestInput(records: unknown[], project = 'nv1-ai') {
  return {
    source: { system: 'discord', type: 'channel', id: 'soporte' },
    scope: { project: { system: 'git', type: 'repository', id: project } },
    records,
  };
}

async function ingest(store: Store, records: unknown[], project = 'nv1-ai'): Promise<void> {
  const result = await feedIngest(store, ingestIdentity, ingestInput(records, project));
  expect(result.ok).toBe(true);
}

function unitIds(store: Store): string[] {
  return (
    store.db.prepare('select id from units order by created_at, id').all() as Array<{ id: string }>
  ).map((row) => row.id);
}

function unitRecordIds(store: Store, unitId: string): string[] {
  return (
    store.db
      .prepare(
        'select r.record_id from unit_records ur join records r on r.uid = ur.record_uid where ur.unit_id = ? order by r.occurred_at, r.record_id',
      )
      .all(unitId) as Array<{ record_id: string }>
  ).map((row) => row.record_id);
}

describe('unit segmentation', () => {
  it('groups records linked by reply_to into one unit', async () => {
    const store = tempStore();
    await ingest(store, [
      record('m1', '2026-03-09T14:31:00Z'),
      record('m2', '2026-03-09T15:02:00Z', { links: { reply_to: 'm1' } }),
    ]);

    const units = unitIds(store);
    expect(units).toHaveLength(1);
    expect(unitRecordIds(store, units[0] as string)).toEqual(['m1', 'm2']);
  });

  it('groups unlinked records in the same container inside the temporal window', async () => {
    const store = tempStore();
    await ingest(store, [
      record('m1', '2026-03-09T10:00:00Z'),
      record('m2', '2026-03-09T10:20:00Z'),
    ]);

    expect(unitIds(store)).toHaveLength(1);
  });

  it('splits unlinked records when the gap exceeds the window', async () => {
    const store = tempStore();
    await ingest(store, [
      record('m1', '2026-03-09T10:00:00Z'),
      record('m2', '2026-03-09T13:00:00Z'),
    ]);

    expect(unitIds(store)).toHaveLength(2);
  });

  it('splits records from different containers', async () => {
    const store = tempStore();
    await ingest(store, [
      record('m1', '2026-03-09T10:00:00Z'),
      record('m2', '2026-03-09T10:01:00Z', {
        container: { system: 'discord', type: 'channel', id: 'otro' },
      }),
    ]);

    expect(unitIds(store)).toHaveLength(2);
  });
});

describe('unit_take', () => {
  it('leases the oldest unit with its records and registered project', async () => {
    const store = tempStore();
    await ingest(store, [
      record('m1', '2026-03-09T14:31:00Z'),
      record('m2', '2026-03-09T15:02:00Z', { links: { reply_to: 'm1' } }),
    ]);

    const before = Date.now();
    const result = await unitTake(store, workerIdentity, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.unit).not.toBeNull();
    if (!result.unit) return;
    expect(result.lease_token).toEqual(expect.any(String));
    expect(Date.parse(result.expires_at ?? '')).toBeGreaterThan(before);
    expect(result.unit.project).toEqual({ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'main' });
    expect(result.unit.records.map((r) => r.id)).toEqual(['m1', 'm2']);
    expect(result.unit.records.every((r) => typeof r.uid === 'string')).toBe(true);

    const row = store.db
      .prepare('select status, leased_by from units where id = ?')
      .get(result.unit.id) as {
      status: string;
      leased_by: string;
    };
    expect(row).toEqual({ status: 'leased', leased_by: 'worker-1' });
  });

  it('never hands the same unit to two concurrent takes', async () => {
    const store = tempStore();
    await ingest(store, [
      record('m1', '2026-03-09T10:00:00Z'),
      record('m2', '2026-03-09T13:00:00Z'),
    ]);

    const [a, b] = await Promise.all([
      unitTake(store, workerIdentity, {}),
      unitTake(store, { id: 'worker-2', type: 'agent', role: 'worker' }, {}),
    ]);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.unit?.id).toBeTruthy();
    expect(b.unit?.id).toBeTruthy();
    expect(a.unit?.id).not.toBe(b.unit?.id);
  });

  it('returns a null unit when nothing is pending', async () => {
    const store = tempStore();
    await ingest(store, [record('m1', '2026-03-09T10:00:00Z')]);

    const first = await unitTake(store, workerIdentity, {});
    const second = await unitTake(store, workerIdentity, {});
    expect(first.ok && first.unit).toBeTruthy();
    expect(second).toEqual({ ok: true, unit: null, lease_token: null, expires_at: null });
  });

  it('returns an expired lease to the pool on the next take', async () => {
    const store = tempStore();
    await ingest(store, [record('m1', '2026-03-09T10:00:00Z')]);

    const first = await unitTake(store, workerIdentity, { lease_seconds: 60 });
    expect(first.ok).toBe(true);
    if (!first.ok || !first.unit) return;

    store.db
      .prepare('update units set lease_expires_at = ? where id = ?')
      .run('2000-01-01T00:00:00.000Z', first.unit.id);

    const second = await unitTake(store, workerIdentity, {});
    expect(second.ok).toBe(true);
    if (!second.ok || !second.unit) return;
    expect(second.unit.id).toBe(first.unit.id);
    expect(second.lease_token).not.toBe(first.lease_token);
  });

  it('filters by project', async () => {
    const store = tempStore();
    await ingest(store, [record('a1', '2026-03-09T10:00:00Z')], 'nv1-ai');
    await ingest(store, [record('b1', '2026-03-09T10:00:00Z')], 'other');

    const result = await unitTake(store, workerIdentity, { project: 'other' });
    expect(result.ok).toBe(true);
    if (!result.ok || !result.unit) return;
    expect(result.unit.project?.id).toBe('other');
    expect(result.unit.records.map((r) => r.id)).toEqual(['b1']);
  });

  it('forbids identities outside the worker role', async () => {
    const store = tempStore();
    const result = await unitTake(store, ingestIdentity, {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.code).toBe('auth.forbidden');
  });
});
