import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CandidateSqliteRepository,
  openStore,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';

function tempStorePath(): string {
  return join(mkdtempSync(join(tmpdir(), 'producer-store-')), 'store.sqlite');
}

describe('store', () => {
  it('opens a sqlite file in WAL mode with the full schema', () => {
    const store = openStore(tempStorePath());
    try {
      const journal = store.db.prepare('pragma journal_mode').get() as { journal_mode: string };
      expect(journal.journal_mode).toBe('wal');

      const tables = (
        store.db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{
          name: string;
        }>
      ).map((row) => row.name);

      for (const table of ['tokens', 'batches', 'records', 'units', 'unit_records', 'receipts']) {
        expect(tables).toContain(table);
      }
      expect(tables).not.toContain('projects');
    } finally {
      store.close();
    }
  });

  it('is idempotent on reopen and keeps data', () => {
    const path = tempStorePath();
    const first = openStore(path);
    first.db
      .prepare(
        'insert into tokens (token_hash, identity_id, identity_type, role, created_at) values (?, ?, ?, ?, ?)',
      )
      .run('hash-1', 'worker-1', 'agent', 'worker', '2026-12-27T00:00:00Z');
    first.close();

    const second = openStore(path);
    try {
      const row = second.db
        .prepare('select identity_id, role from tokens where token_hash = ?')
        .get('hash-1');
      expect(row).toMatchObject({ identity_id: 'worker-1', role: 'worker' });
    } finally {
      second.close();
    }
  });

  it('applies limit and claim class filter inside the listOpen query', () => {
    const store = openStore(tempStorePath());
    try {
      const repo = new CandidateSqliteRepository(store);
      const base = {
        projectId: 'p1',
        status: 'open' as const,
        statement: 's',
        createdAt: '2026-03-09T00:00:00Z',
        updatedAt: '2026-03-09T00:00:00Z',
      };
      repo.insert({ ...base, id: 'c1', receiptId: 'r1', claimClass: 'bug', dedupeKey: 'k1' });
      repo.insert({ ...base, id: 'c2', receiptId: 'r2', claimClass: 'feature', dedupeKey: 'k2' });
      repo.insert({ ...base, id: 'c3', receiptId: 'r3', claimClass: 'bug', dedupeKey: 'k3' });

      expect(repo.listOpen(null, { claimClass: 'feature' }).map((c) => c.id)).toEqual(['c2']);
      expect(repo.listOpen(null, { claimClass: 'bug', limit: 1 }).map((c) => c.id)).toEqual(['c1']);
      expect(repo.listOpen('p1').map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
    } finally {
      store.close();
    }
  });

  it('keeps receipts append-only', () => {
    const store = openStore(tempStorePath());
    try {
      store.db
        .prepare('insert into receipts (receipt_id, receipt_json, created_at) values (?, ?, ?)')
        .run('r1', '{"receipt_id":"r1"}', '2026-12-27T00:00:00Z');

      expect(() =>
        store.db
          .prepare('update receipts set receipt_json = ? where receipt_id = ?')
          .run('{}', 'r1'),
      ).toThrow(/append-only/);
      expect(() => store.db.prepare('delete from receipts where receipt_id = ?').run('r1')).toThrow(
        /append-only/,
      );
    } finally {
      store.close();
    }
  });
});
