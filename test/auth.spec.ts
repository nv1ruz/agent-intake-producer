import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { authenticate, issueToken, revokeToken } from '../src/auth.js';
import { openStore, type Store } from '../src/store/db.js';

let store: Store;

beforeAll(() => {
  store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-auth-')), 'store.sqlite'));
});

describe('auth', () => {
  it('issueToken returns a raw token and resolves it to its identity', () => {
    const raw = issueToken(store, { id: 'discord-bot', type: 'agent', role: 'ingest' });
    expect(raw.length).toBeGreaterThanOrEqual(32);

    expect(authenticate(store, raw)).toEqual({ id: 'discord-bot', type: 'agent', role: 'ingest' });
  });

  it('stores only the token hash, never the raw token', () => {
    const raw = issueToken(store, { id: 'me', type: 'human', role: 'human', label: 'laptop' });
    const row = store.db
      .prepare('select token_hash, identity_id, identity_type, role from tokens')
      .all() as Array<{
      token_hash: string;
      identity_id: string;
      identity_type: string;
      role: string;
    }>;

    expect(row.some((r) => r.token_hash === raw)).toBe(false);
    expect(row.every((r) => r.token_hash.length === 64)).toBe(true);
    expect(row.find((r) => r.identity_id === 'me')).toMatchObject({
      identity_type: 'human',
      role: 'human',
    });
  });

  it('returns null for unknown and revoked tokens', () => {
    expect(authenticate(store, 'not-a-token')).toBeNull();

    const raw = issueToken(store, { id: 'worker-1', type: 'agent', role: 'worker' });
    revokeToken(store, raw);
    expect(authenticate(store, raw)).toBeNull();
  });

  it('rejects invalid identity and role combinations at issue time', () => {
    expect(() => issueToken(store, { id: 'x', type: 'agent', role: 'human' })).toThrow(
      /human role/,
    );
    expect(() => issueToken(store, { id: 'x', type: 'service', role: 'ingest' })).toThrow(
      /service/,
    );
  });
});
