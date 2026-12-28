import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openStore } from '../src/app/intake/infrastructure/repositories/sqlite/index.js';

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

      for (const table of [
        'projects',
        'tokens',
        'batches',
        'records',
        'units',
        'unit_records',
        'receipts',
      ]) {
        expect(tables).toContain(table);
      }
    } finally {
      store.close();
    }
  });

  it('is idempotent on reopen and keeps data', () => {
    const path = tempStorePath();
    const first = openStore(path);
    first.db
      .prepare('insert into projects (id, repo, branch, created_at) values (?, ?, ?, ?)')
      .run('nv1-ai', '/repos/nv1-ai', 'main', '2026-12-27T00:00:00Z');
    first.close();

    const second = openStore(path);
    try {
      const row = second.db.prepare('select repo, branch from projects where id = ?').get('nv1-ai');
      expect(row).toMatchObject({ repo: '/repos/nv1-ai', branch: 'main' });
    } finally {
      second.close();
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
