import type { ICandidateWithContentHash } from '../repositories/index.js';

/** Cómo se trata una mención frente al estado previo de candidatos con la misma clave. */
export type DedupeMode = 'new' | 'duplicate' | 'reopen';

/**
 * Decisión de dedupe para una mención.
 *
 * `candidateId` es el candidato a vincular (existente en `duplicate`, nuevo en
 * `new`/`reopen`); `referenceReceiptId` es el recibo citado en
 * `duplicate_of`/`resurfaced`.
 */
export interface IDedupePlan {
  mode: DedupeMode;
  dedupeKey: string;
  candidateId: string;
  referenceReceiptId: string | null;
  referenceContentHash: string | null;
  evidenceKeys: string[];
  insertCandidate: boolean;
}

/** Estado previo que la aplicación resuelve por clave de dedupe antes de consultar. */
export interface IDedupeInput {
  dedupeKey: string;
  evidenceKeys: readonly string[];
  open: ICandidateWithContentHash | null;
  decided: ICandidateWithContentHash | null;
  decidedEvidenceKeys: readonly string[];
}

/**
 * Clasifica una mención como candidato nuevo, duplicado o reapertura.
 *
 * Un candidato abierto siempre recibe la mención como duplicado; uno aceptado
 * queda cerrado aunque llegue evidencia nueva; un descartado sólo reabre si la
 * mención cita una fuente de evidencia que no estaba registrada. Dentro de una
 * misma submission, una mención repetida se colapsa sobre la primera para no
 * abrir dos candidatos con la misma clave.
 */
export class DedupeCandidatesService {
  private readonly generateId: () => string;

  constructor(generateId: () => string) {
    this.generateId = generateId;
  }

  public plan(input: IDedupeInput): IDedupePlan {
    const keys = [...new Set(input.evidenceKeys)];

    if (input.open) {
      return {
        mode: 'duplicate',
        dedupeKey: input.dedupeKey,
        candidateId: input.open.candidate.id,
        referenceReceiptId: input.open.candidate.receiptId,
        referenceContentHash: input.open.contentHash,
        evidenceKeys: keys,
        insertCandidate: false,
      };
    }

    if (!input.decided) {
      return {
        mode: 'new',
        dedupeKey: input.dedupeKey,
        candidateId: this.generateId(),
        referenceReceiptId: null,
        referenceContentHash: null,
        evidenceKeys: keys,
        insertCandidate: true,
      };
    }

    if (input.decided.candidate.status === 'accepted') {
      return this.duplicateOf(input.decided, input.dedupeKey, keys);
    }

    const known = new Set(input.decidedEvidenceKeys);
    const hasNewEvidence = keys.some((key) => !known.has(key));
    if (hasNewEvidence) {
      return {
        mode: 'reopen',
        dedupeKey: input.dedupeKey,
        candidateId: this.generateId(),
        referenceReceiptId: input.decided.candidate.receiptId,
        referenceContentHash: input.decided.contentHash,
        evidenceKeys: keys,
        insertCandidate: true,
      };
    }

    return this.duplicateOf(input.decided, input.dedupeKey, keys);
  }

  /**
   * Colapsa un plan nuevo o reabierto sobre un candidato ya planificado en la
   * misma submission. Un plan que ya era `duplicate` se devuelve intacto.
   */
  public joinEarlier(
    plan: IDedupePlan,
    earlier: { candidateId: string; receiptId: string },
  ): IDedupePlan {
    if (plan.mode === 'duplicate') return plan;
    return {
      ...plan,
      mode: 'duplicate',
      candidateId: earlier.candidateId,
      referenceReceiptId: earlier.receiptId,
      referenceContentHash: null,
      insertCandidate: false,
    };
  }

  private duplicateOf(
    match: ICandidateWithContentHash,
    dedupeKey: string,
    evidenceKeys: string[],
  ): IDedupePlan {
    return {
      mode: 'duplicate',
      dedupeKey,
      candidateId: match.candidate.id,
      referenceReceiptId: match.candidate.receiptId,
      referenceContentHash: match.contentHash,
      evidenceKeys,
      insertCandidate: false,
    };
  }
}
