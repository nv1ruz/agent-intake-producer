import type { CandidateStatus, ClaimClass, ICandidateEntity } from '../entities/index.js';

/** Filtros de la vista de candidatos abiertos; se aplican en la consulta, no en memoria. */
export interface ICandidateListFilter {
  limit?: number;
  claimClass?: ClaimClass;
}

/** Candidato con el hash del recibo que lo referencia. */
export interface ICandidateWithContentHash {
  candidate: ICandidateEntity;
  contentHash: string | null;
}

/**
 * Estado de candidatos y evidencia acumulada por su clave de dedupe.
 *
 * `listEvidenceKeys` alimenta la regla de reapertura: un candidato descartado
 * sólo vuelve si la nueva mención cita una fuente que no estaba registrada.
 */
export interface ICandidateRepository {
  findOpenByDedupe(dedupeKey: string, projectId: string | null): ICandidateWithContentHash | null;
  findLatestDecidedByDedupe(
    dedupeKey: string,
    projectId: string | null,
  ): ICandidateWithContentHash | null;
  listEvidenceKeys(candidateId: string): string[];
  insert(candidate: ICandidateEntity): void;
  recordEvidence(candidateId: string, keys: readonly string[], createdAt: string): void;
  setStatus(candidateId: string, status: CandidateStatus, updatedAt: string): void;
  findById(candidateId: string): ICandidateEntity | null;
  listOpen(project: string | null, filter?: ICandidateListFilter): ICandidateEntity[];
  countOpen(): number;
}
