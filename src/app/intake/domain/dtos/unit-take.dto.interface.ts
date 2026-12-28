import type { IIdentityEntity, IProjectEntity } from '../entities/index.js';

/** Entrada del lease de unidad: proyecto y TTL opcionales. */
export interface IUnitTakePayloadDto {
  identity: IIdentityEntity;
  project?: string;
  lease_seconds?: number;
}

/** Record entregado al worker con su uid interno. */
export interface IUnitTakeUnitRecordDto {
  uid: string;
  [key: string]: unknown;
}

/** Lease otorgado o `unit: null` si no hay pendientes. */
export interface IUnitTakeResultDto {
  lease_token: string | null;
  expires_at: string | null;
  unit: {
    id: string;
    project: IProjectEntity | null;
    records: IUnitTakeUnitRecordDto[];
  } | null;
}
