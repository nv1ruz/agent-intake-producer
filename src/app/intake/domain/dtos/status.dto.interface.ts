import type { IIdentityEntity } from '../entities/index.js';

export interface IStatusPayloadDto {
  identity: IIdentityEntity;
}

export interface IStatusResultDto {
  units_pending: number;
  units_leased: number;
  units_done: number;
  receipts: number;
  open_candidates: number;
  last_ingest_at: string | null;
}
