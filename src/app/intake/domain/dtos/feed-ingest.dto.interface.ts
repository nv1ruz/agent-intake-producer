import type { AgentIntakeExternalReference, AirFeedRecord } from '@nv1ruz/agent-intake-receipt';
import type { IIdentityEntity } from '../entities/index.js';

/** Entrada de la ingesta: fuente, alcance y records a validar. */
export interface IFeedIngestPayloadDto {
  identity: IIdentityEntity;
  source: AgentIntakeExternalReference;
  scope?: { project?: AgentIntakeExternalReference };
  records: AirFeedRecord[];
}

/** Resultado del batch; ids y root son nulos si todo era duplicado. */
export interface IFeedIngestResultDto {
  batch_id: string | null;
  feed_id: string | null;
  root: string | null;
  record_count: number;
  accepted: number;
  duplicated: number;
}
