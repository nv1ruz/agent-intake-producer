import type {
  CandidateStatus,
  ClaimClass,
  ICandidateEntity,
} from '../../../domain/entities/index.js';
import type {
  ICandidateRepository,
  ICandidateWithContentHash,
} from '../../../domain/repositories/index.js';
import type { Store } from './store.js';

interface ICandidateRow {
  id: string;
  project_id: string | null;
  dedupe_key: string;
  status: CandidateStatus;
  receipt_id: string;
  statement: string;
  claim_class: ClaimClass;
  created_at: string;
  updated_at: string;
  content_hash?: string | null;
}

function toCandidate(row: ICandidateRow): ICandidateEntity {
  return {
    id: row.id,
    projectId: row.project_id,
    dedupeKey: row.dedupe_key,
    status: row.status,
    receiptId: row.receipt_id,
    statement: row.statement,
    claimClass: row.claim_class,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toCandidateWithHash(row: ICandidateRow): ICandidateWithContentHash {
  return {
    candidate: toCandidate(row),
    contentHash: row.content_hash ?? null,
  };
}

const CANDIDATE_COLUMNS =
  'c.id, c.project_id, c.dedupe_key, c.status, c.receipt_id, c.statement, c.claim_class, c.created_at, c.updated_at';

/** Estado de candidatos + evidencia acumulada; la unicidad de abiertos la garantiza un índice parcial. */
export class CandidateSqliteRepository implements ICandidateRepository {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  public findOpenByDedupe(
    dedupeKey: string,
    projectId: string | null,
  ): ICandidateWithContentHash | null {
    const row = this.store.db
      .prepare(
        `select ${CANDIDATE_COLUMNS}, r.content_hash from candidates c left join receipts r on r.receipt_id = c.receipt_id where c.dedupe_key = ? and c.project_id is ? and c.status = 'open' order by c.updated_at desc, c.id desc limit 1`,
      )
      .get(dedupeKey, projectId) as ICandidateRow | undefined;
    return row ? toCandidateWithHash(row) : null;
  }

  public findLatestDecidedByDedupe(
    dedupeKey: string,
    projectId: string | null,
  ): ICandidateWithContentHash | null {
    const row = this.store.db
      .prepare(
        `select ${CANDIDATE_COLUMNS}, r.content_hash from candidates c left join receipts r on r.receipt_id = c.receipt_id where c.dedupe_key = ? and c.project_id is ? and c.status in ('dismissed', 'accepted') order by c.updated_at desc, c.id desc limit 1`,
      )
      .get(dedupeKey, projectId) as ICandidateRow | undefined;
    return row ? toCandidateWithHash(row) : null;
  }

  public listEvidenceKeys(candidateId: string): string[] {
    const rows = this.store.db
      .prepare('select source_key from candidate_evidence where candidate_id = ?')
      .all(candidateId) as Array<{ source_key: string }>;
    return rows.map((row) => row.source_key);
  }

  public insert(candidate: ICandidateEntity): void {
    this.store.db
      .prepare(
        'insert into candidates (id, project_id, dedupe_key, status, receipt_id, statement, claim_class, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        candidate.id,
        candidate.projectId,
        candidate.dedupeKey,
        candidate.status,
        candidate.receiptId,
        candidate.statement,
        candidate.claimClass,
        candidate.createdAt,
        candidate.updatedAt,
      );
  }

  // Sin transacción propia: la atomicidad la garantiza el UnitOfWork del caso de uso.
  public recordEvidence(candidateId: string, keys: readonly string[], createdAt: string): void {
    const db = this.store.db;
    const insert = db.prepare(
      'insert or ignore into candidate_evidence (candidate_id, source_key, created_at) values (?, ?, ?)',
    );
    for (const key of keys) {
      insert.run(candidateId, key, createdAt);
    }
    db.prepare('update candidates set updated_at = ? where id = ?').run(createdAt, candidateId);
  }

  public setStatus(candidateId: string, status: CandidateStatus, updatedAt: string): void {
    this.store.db
      .prepare('update candidates set status = ?, updated_at = ? where id = ?')
      .run(status, updatedAt, candidateId);
  }

  public findById(candidateId: string): ICandidateEntity | null {
    const row = this.store.db
      .prepare(`select ${CANDIDATE_COLUMNS} from candidates c where c.id = ?`)
      .get(candidateId) as ICandidateRow | undefined;
    return row ? toCandidate(row) : null;
  }

  public listOpen(project: string | null): ICandidateEntity[] {
    const rows = project
      ? (this.store.db
          .prepare(
            `select ${CANDIDATE_COLUMNS} from candidates c where c.status = 'open' and c.project_id = ? order by c.created_at, c.id`,
          )
          .all(project) as unknown as ICandidateRow[])
      : (this.store.db
          .prepare(
            `select ${CANDIDATE_COLUMNS} from candidates c where c.status = 'open' order by c.created_at, c.id`,
          )
          .all() as unknown as ICandidateRow[]);
    return rows.map(toCandidate);
  }

  public countOpen(): number {
    const row = this.store.db
      .prepare("select count(*) as n from candidates where status = 'open'")
      .get() as { n: number } | undefined;
    return row?.n ?? 0;
  }
}
