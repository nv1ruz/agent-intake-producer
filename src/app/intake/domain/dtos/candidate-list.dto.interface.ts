import type { ClaimClass, IIdentityEntity } from '../entities/index.js';

/** Filtros de la vista de la mañana. */
export interface ICandidateListPayloadDto {
  identity: IIdentityEntity;
  project?: string;
  class?: ClaimClass;
  limit?: number;
}

/** Evidencia de un candidato, agregada y deduplicada. */
export interface ICandidateEvidenceDto {
  id: string;
  kind: string;
  origin: string;
  summary: string;
  ref?: unknown;
  excerpt?: string;
}

/** Candidato abierto listo para revisión humana. */
export interface ICandidateSummaryDto {
  receipt_id: string;
  title: string;
  summary: string;
  class: ClaimClass;
  project: string | null;
  claim_level: string | null;
  mentions: number;
  created_at: string;
  evidence: ICandidateEvidenceDto[];
}

/** Lista de candidatos abiertos. */
export interface ICandidateListResultDto {
  candidates: ICandidateSummaryDto[];
}
