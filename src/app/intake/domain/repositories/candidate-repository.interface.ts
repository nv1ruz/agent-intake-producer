import type { CandidateStatus, ICandidateEntity } from '../entities/index.js';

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
  listOpen(project: string | null): ICandidateEntity[];
  countOpen(): number;
}
