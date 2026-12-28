import type { IIdentityEntity, ITokenRecordEntity } from '../../../domain/entities/index.js';
import type { ITokenRepository } from '../../../domain/repositories/index.js';
import type { Store } from './store.js';

/** Repositorio sqlite de tokens por hash (nunca el valor crudo). */
export class TokenSqliteRepository implements ITokenRepository {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  public save(record: ITokenRecordEntity): void {
    this.store.db
      .prepare(
        'insert into tokens (token_hash, identity_id, identity_type, role, label, created_at) values (?, ?, ?, ?, ?, ?)',
      )
      .run(
        record.tokenHash,
        record.identityId,
        record.identityType,
        record.role,
        record.label,
        record.createdAt,
      );
  }

  public findActiveByHash(tokenHash: string): IIdentityEntity | null {
    const row = this.store.db
      .prepare(
        'select identity_id, identity_type, role from tokens where token_hash = ? and revoked_at is null',
      )
      .get(tokenHash) as
      | {
          identity_id: string;
          identity_type: IIdentityEntity['type'];
          role: IIdentityEntity['role'];
        }
      | undefined;
    if (!row) return null;
    return { id: row.identity_id, type: row.identity_type, role: row.role };
  }

  public revokeByHash(tokenHash: string, revokedAt: string): void {
    this.store.db
      .prepare('update tokens set revoked_at = ? where token_hash = ? and revoked_at is null')
      .run(revokedAt, tokenHash);
  }
}
