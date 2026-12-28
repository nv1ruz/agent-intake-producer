import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createIntakeModule } from '../src/app/intake/composition-root.js';
import type { TokenManagerService } from '../src/app/intake/infrastructure/external-services/index.js';
import {
  openStore,
  type Store,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';

let store: Store;
let tokens: TokenManagerService;

beforeAll(() => {
  store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-auth-')), 'store.sqlite'));
  tokens = createIntakeModule({ store }).tokenManager;
});

describe('auth', () => {
  it('issueToken returns a raw token and resolves it to its identity', () => {
    const raw = tokens.issueToken({ id: 'discord-bot', type: 'agent', role: 'ingest' });
    expect(raw.length).toBeGreaterThanOrEqual(32);

    expect(tokens.authenticate(raw)).toEqual({
      id: 'discord-bot',
      type: 'agent',
      role: 'ingest',
    });
  });

  it('stores only the token hash, never the raw token', () => {
    const raw = tokens.issueToken({ id: 'me', type: 'human', role: 'human', label: 'laptop' });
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
    expect(tokens.authenticate('not-a-token')).toBeNull();

    const raw = tokens.issueToken({ id: 'worker-1', type: 'agent', role: 'worker' });
    tokens.revokeToken(raw);
    expect(tokens.authenticate(raw)).toBeNull();
  });

  it('rejects invalid identity and role combinations at issue time', () => {
    expect(() => tokens.issueToken({ id: 'x', type: 'agent', role: 'human' })).toThrow(
      /human role/,
    );
    expect(() => tokens.issueToken({ id: 'x', type: 'service', role: 'ingest' })).toThrow(
      /service/,
    );
  });
});
