import type { IIdentityEntity, IProjectEntity } from '../entities/index.js';

export interface IUnitTakePayloadDto {
  identity: IIdentityEntity;
  project?: string;
  lease_seconds?: number;
}

export interface IUnitTakeUnitRecordDto {
  uid: string;
  [key: string]: unknown;
}

export interface IUnitTakeResultDto {
  lease_token: string | null;
  expires_at: string | null;
  unit: {
    id: string;
    project: IProjectEntity | null;
    records: IUnitTakeUnitRecordDto[];
  } | null;
}
