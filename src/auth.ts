import { createHash, randomBytes } from 'node:crypto';
import type { Store } from './store/db.js';

export type Role = 'ingest' | 'worker' | 'human' | 'reader';
export type IdentityType = 'agent' | 'human' | 'service';

export interface Identity {
  id: string;
  type: IdentityType;
  role: Role;
}

export interface TokenSpec {
  id: string;
  type: IdentityType;
  role: Role;
  label?: string;
}

function hashToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function assertCompatible(spec: TokenSpec): void {
  if (spec.type === 'service') {
    throw new Error('service identities are internal; no client token is issued for them');
  }
  if ((spec.type === 'human') !== (spec.role === 'human')) {
    throw new Error('the human role is reserved for human identities');
  }
}

export function issueToken(store: Store, spec: TokenSpec): string {
  assertCompatible(spec);
  const raw = randomBytes(32).toString('base64url');
  store.db
    .prepare(
      'insert into tokens (token_hash, identity_id, identity_type, role, label, created_at) values (?, ?, ?, ?, ?, ?)',
    )
    .run(
      hashToken(raw),
      spec.id,
      spec.type,
      spec.role,
      spec.label ?? null,
      new Date().toISOString(),
    );
  return raw;
}

export function authenticate(store: Store, raw: string): Identity | null {
  const row = store.db
    .prepare(
      'select identity_id, identity_type, role from tokens where token_hash = ? and revoked_at is null',
    )
    .get(hashToken(raw)) as
    | { identity_id: string; identity_type: IdentityType; role: Role }
    | undefined;
  if (!row) return null;
  return { id: row.identity_id, type: row.identity_type, role: row.role };
}

export function revokeToken(store: Store, raw: string): void {
  store.db
    .prepare('update tokens set revoked_at = ? where token_hash = ? and revoked_at is null')
    .run(new Date().toISOString(), hashToken(raw));
}
