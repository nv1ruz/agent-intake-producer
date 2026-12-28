import type { IIdentityEntity, ITokenRecordEntity } from '../entities/index.js';

/** Persistencia de tokens por hash: el valor crudo nunca se guarda. */
export interface ITokenRepository {
  save(record: ITokenRecordEntity): void;
  findActiveByHash(tokenHash: string): IIdentityEntity | null;
  revokeByHash(tokenHash: string, revokedAt: string): void;
}
