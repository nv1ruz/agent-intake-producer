import type { AgentIntakeExternalReference } from '@nv1ruz/agent-intake-receipt';
import type { ClaimClass, IIdentityEntity } from '../entities/index.js';

export type ClaimVerdict = 'located' | 'absent' | 'unclear';

export interface IUnitSubmitEvidenceInputDto {
  record_uid: string;
  excerpt: string;
}

export interface IUnitSubmitFindingInputDto {
  ref: AgentIntakeExternalReference;
  note: string;
  symbol?: string;
}

export interface IUnitSubmitClaimInputDto {
  statement: string;
  class: ClaimClass;
  evidence: IUnitSubmitEvidenceInputDto[];
  verdict: ClaimVerdict;
  findings?: IUnitSubmitFindingInputDto[];
  missing?: string[];
}

export interface IUnitSubmitNoiseInputDto {
  disposition: 'noise';
  summary: string;
  statement: string;
  class: ClaimClass;
}

export interface IUnitSubmitClaimsInputDto {
  claims: IUnitSubmitClaimInputDto[];
}

export type IUnitSubmitResultInputDto = IUnitSubmitNoiseInputDto | IUnitSubmitClaimsInputDto;

export interface IUnitSubmitPayloadDto {
  identity: IIdentityEntity;
  lease_token: string;
  result: IUnitSubmitResultInputDto;
}

export interface IUnitSubmitReceiptSummaryDto {
  receipt_id: string;
  claim_level: string | null;
  content_hash: string;
}

export interface IUnitSubmitResultDto {
  receipts: IUnitSubmitReceiptSummaryDto[];
}
