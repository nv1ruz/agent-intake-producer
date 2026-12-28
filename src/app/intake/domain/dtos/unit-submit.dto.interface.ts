import type { AgentIntakeExternalReference } from '@nv1ruz/agent-intake-receipt';
import type { ClaimClass, IIdentityEntity } from '../entities/index.js';

/** Veredicto de investigación de un claim sobre el repo. */
export type ClaimVerdict = 'located' | 'absent' | 'unclear';

/** Cita de un record de la unidad; el excerpt debe ser literal. */
export interface IUnitSubmitEvidenceInputDto {
  record_uid: string;
  excerpt: string;
}

/** Hallazgo en el repo que respalda un claim. */
export interface IUnitSubmitFindingInputDto {
  ref: AgentIntakeExternalReference;
  note: string;
  symbol?: string;
}

/** Afirmación propuesta con su clase, evidencia y hallazgos. */
export interface IUnitSubmitClaimInputDto {
  statement: string;
  class: ClaimClass;
  evidence: IUnitSubmitEvidenceInputDto[];
  verdict: ClaimVerdict;
  findings?: IUnitSubmitFindingInputDto[];
  missing?: string[];
}

/** Propuesta de ruido: la unidad no tiene claim accionable. */
export interface IUnitSubmitNoiseInputDto {
  disposition: 'noise';
  summary: string;
  statement: string;
  class: ClaimClass;
}

/** Propuesta con uno o más claims. */
export interface IUnitSubmitClaimsInputDto {
  claims: IUnitSubmitClaimInputDto[];
}

/** Propuesta del agente: ruido o lista de claims. */
export type IUnitSubmitResultInputDto = IUnitSubmitNoiseInputDto | IUnitSubmitClaimsInputDto;

/** Entrada del submit: lease, identidad y propuesta. */
export interface IUnitSubmitPayloadDto {
  identity: IIdentityEntity;
  lease_token: string;
  result: IUnitSubmitResultInputDto;
}

/** Resumen del recibo emitido por claim. */
export interface IUnitSubmitReceiptSummaryDto {
  receipt_id: string;
  claim_level: string | null;
  content_hash: string;
}

/** Recibos emitidos por el submit. */
export interface IUnitSubmitResultDto {
  receipts: IUnitSubmitReceiptSummaryDto[];
}
