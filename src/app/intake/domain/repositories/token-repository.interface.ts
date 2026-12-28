import type { IIdentityEntity, ITokenRecordEntity } from '../entities/index.js';

export interface ITokenRepository {
  save(record: ITokenRecordEntity): void;
  findActiveByHash(tokenHash: string): IIdentityEntity | null;
  revokeByHash(tokenHash: string, revokedAt: string): void;
}
