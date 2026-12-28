import type { IIdentityEntity } from '../entities/index.js';

/** Entrada del caso de uso de estado (sólo identidad). */
export interface IStatusPayloadDto {
  identity: IIdentityEntity;
}

/** Contadores operativos del productor. */
export interface IStatusResultDto {
  units_pending: number;
  units_leased: number;
  units_done: number;
  receipts: number;
  open_candidates: number;
  last_ingest_at: string | null;
}
