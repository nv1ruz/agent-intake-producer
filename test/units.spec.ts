import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AirFeedRecord } from '@nv1ruz/agent-intake-receipt';
import { describe, expect, it } from 'vitest';
import { createIntakeModule, type IntakeModule } from '../src/app/intake/composition-root.js';
import type { IIdentityEntity } from '../src/app/intake/domain/entities/index.js';
import {
  openStore,
  type Store,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';
import { EProcessStatus } from '../src/common/interfaces/index.js';

const ingestIdentity: IIdentityEntity = { id: 'discord-bot', type: 'agent', role: 'ingest' };
const workerIdentity: IIdentityEntity = { id: 'worker-1', type: 'agent', role: 'worker' };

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

function record(
  id: string,
  occurred_at: string,
  extra: Record<string, unknown> = {},
): AirFeedRecord {
  return {
    id,
    source: { system: 'discord', type: 'message', id: `src-${id}` },
    container: { system: 'discord', type: 'channel', id: 'soporte' },
    occurred_at,
    text: `text ${id}`,
    ...extra,
  } as AirFeedRecord;
}

function ingestInput(records: AirFeedRecord[], project = 'nv1-ai') {
  return {
    source: { system: 'discord', type: 'channel', id: 'soporte' },
    scope: { project: { system: 'git', type: 'repository', id: project } },
    records,
  };
}

async function ingest(
  module: IntakeModule,
  records: AirFeedRecord[],
  project = 'nv1-ai',
): Promise<void> {
  const result = await module.useCases.ingestFeed.execute({
    identity: ingestIdentity,
    ...ingestInput(records, project),
  });
  expect(result.status).toBe(EProcessStatus.SUCCESS);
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
    const module = createIntakeModule({ store });
    await ingest(module, [
      record('m1', '2026-03-09T14:31:00Z'),
      record('m2', '2026-03-09T15:02:00Z', { links: { reply_to: 'm1' } }),
    ]);

    const units = unitIds(store);
    expect(units).toHaveLength(1);
    expect(unitRecordIds(store, units[0] as string)).toEqual(['m1', 'm2']);
  });

  it('groups unlinked records in the same container inside the temporal window', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    await ingest(module, [
      record('m1', '2026-03-09T10:00:00Z'),
      record('m2', '2026-03-09T10:20:00Z'),
    ]);

    expect(unitIds(store)).toHaveLength(1);
  });

  it('splits unlinked records when the gap exceeds the window', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    await ingest(module, [
      record('m1', '2026-03-09T10:00:00Z'),
      record('m2', '2026-03-09T13:00:00Z'),
    ]);

    expect(unitIds(store)).toHaveLength(2);
  });

  it('splits records from different containers', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    await ingest(module, [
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
    const module = createIntakeModule({ store });
    await ingest(module, [
      record('m1', '2026-03-09T14:31:00Z'),
      record('m2', '2026-03-09T15:02:00Z', { links: { reply_to: 'm1' } }),
    ]);

    const before = Date.now();
    const result = await module.useCases.takeUnit.execute({ identity: workerIdentity });
    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS) return;
    const data = result.data;
    if (!data) return;

    expect(data.unit).not.toBeNull();
    if (!data.unit) return;
    expect(data.lease_token).toEqual(expect.any(String));
    expect(Date.parse(data.expires_at ?? '')).toBeGreaterThan(before);
    expect(data.unit.project).toEqual({ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'main' });
    expect(data.unit.records.map((r) => r.id)).toEqual(['m1', 'm2']);
    expect(data.unit.records.every((r) => typeof r.uid === 'string')).toBe(true);

    const row = store.db
      .prepare('select status, leased_by from units where id = ?')
      .get(data.unit.id) as {
      status: string;
      leased_by: string;
    };
    expect(row).toEqual({ status: 'leased', leased_by: 'worker-1' });
  });

  it('never hands the same unit to two concurrent takes', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    await ingest(module, [
      record('m1', '2026-03-09T10:00:00Z'),
      record('m2', '2026-03-09T13:00:00Z'),
    ]);

    const [a, b] = await Promise.all([
      module.useCases.takeUnit.execute({ identity: workerIdentity }),
      module.useCases.takeUnit.execute({
        identity: { id: 'worker-2', type: 'agent', role: 'worker' },
      }),
    ]);
    expect(a.status === EProcessStatus.SUCCESS && b.status === EProcessStatus.SUCCESS).toBe(true);
    if (a.status !== EProcessStatus.SUCCESS || b.status !== EProcessStatus.SUCCESS) return;
    expect(a.data?.unit?.id).toBeTruthy();
    expect(b.data?.unit?.id).toBeTruthy();
    expect(a.data?.unit?.id).not.toBe(b.data?.unit?.id);
  });

  it('returns a null unit when nothing is pending', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    await ingest(module, [record('m1', '2026-03-09T10:00:00Z')]);

    const first = await module.useCases.takeUnit.execute({ identity: workerIdentity });
    const second = await module.useCases.takeUnit.execute({ identity: workerIdentity });
    expect(first.status === EProcessStatus.SUCCESS && first.data?.unit).toBeTruthy();
    expect(second.status).toBe(EProcessStatus.SUCCESS);
    expect(second.data).toEqual({ lease_token: null, expires_at: null, unit: null });
  });

  it('returns an expired lease to the pool on the next take', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    await ingest(module, [record('m1', '2026-03-09T10:00:00Z')]);

    const first = await module.useCases.takeUnit.execute({
      identity: workerIdentity,
      lease_seconds: 60,
    });
    expect(first.status).toBe(EProcessStatus.SUCCESS);
    if (first.status !== EProcessStatus.SUCCESS || !first.data?.unit) return;

    store.db
      .prepare('update units set lease_expires_at = ? where id = ?')
      .run('2000-01-01T00:00:00.000Z', first.data.unit.id);

    const second = await module.useCases.takeUnit.execute({ identity: workerIdentity });
    expect(second.status).toBe(EProcessStatus.SUCCESS);
    if (second.status !== EProcessStatus.SUCCESS || !second.data?.unit) return;
    expect(second.data.unit.id).toBe(first.data.unit.id);
    expect(second.data.lease_token).not.toBe(first.data.lease_token);
  });

  it('filters by project', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    await ingest(module, [record('a1', '2026-03-09T10:00:00Z')], 'nv1-ai');
    await ingest(module, [record('b1', '2026-03-09T10:00:00Z')], 'other');

    const result = await module.useCases.takeUnit.execute({
      identity: workerIdentity,
      project: 'other',
    });
    expect(result.status).toBe(EProcessStatus.SUCCESS);
    if (result.status !== EProcessStatus.SUCCESS || !result.data?.unit) return;
    expect(result.data.unit.project?.id).toBe('other');
    expect(result.data.unit.records.map((r) => r.id)).toEqual(['b1']);
  });

  it('forbids identities outside the worker role', async () => {
    const store = tempStore();
    const module = createIntakeModule({ store });
    const result = await module.useCases.takeUnit.execute({ identity: ingestIdentity });
    expect(result.status).toBe(EProcessStatus.INVALID);
    if (result.status !== EProcessStatus.INVALID) return;
    expect(result.issues?.[0]?.code).toBe('auth.forbidden');
  });
});
