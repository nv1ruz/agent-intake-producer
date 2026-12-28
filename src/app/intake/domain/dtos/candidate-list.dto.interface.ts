import type { ClaimClass, IIdentityEntity } from '../entities/index.js';

export interface ICandidateListPayloadDto {
  identity: IIdentityEntity;
  project?: string;
  class?: ClaimClass;
  limit?: number;
}

export interface ICandidateEvidenceDto {
  id: string;
  kind: string;
  origin: string;
  summary: string;
  ref?: unknown;
  excerpt?: string;
}

export interface ICandidateSummaryDto {
  receipt_id: string;
  title: string;
  summary: string;
  class: string;
  project: string | null;
  claim_level: string | null;
  mentions: number;
  created_at: string;
  evidence: ICandidateEvidenceDto[];
}

export interface ICandidateListResultDto {
  candidates: ICandidateSummaryDto[];
}
