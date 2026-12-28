import { randomUUID } from 'node:crypto';
import type { AgentIntakeExternalReference } from '@nv1ruz/agent-intake-receipt';
import type { Store } from '../store/db.js';

export interface DedupePlan {
  mode: 'new' | 'duplicate' | 'reopen';
  dedupeKey: string;
  candidateId: string;
  /** Candidate receipt this mention refers to (duplicate/reopen), null for a new candidate. */
  referenceReceiptId: string | null;
  referenceContentHash: string | null;
  evidenceKeys: string[];
  insertCandidate: boolean;
}

export function normalizeStatement(statement: string): string {
  const normalized = statement
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return normalized.length > 0 ? normalized : statement.trim().toLowerCase();
}

export function sourceKey(ref: AgentIntakeExternalReference): string {
  return JSON.stringify([ref.system, ref.type, ref.id]);
}

interface CandidateRow {
  id: string;
  receipt_id: string;
  content_hash: string | null;
}

export function resolveDedupe(
  store: Store,
  projectId: string | null,
  statement: string,
  evidenceKeys: string[],
): DedupePlan {
  const dedupeKey = normalizeStatement(statement);
  const keys = [...new Set(evidenceKeys)];

  const open = store.db
    .prepare(
      "select c.id, c.receipt_id, r.content_hash from candidates c left join receipts r on r.receipt_id = c.receipt_id where c.dedupe_key = ? and c.project_id is ? and c.status = 'open' order by c.updated_at desc, c.id desc limit 1",
    )
    .get(dedupeKey, projectId) as CandidateRow | undefined;
  if (open) {
    return {
      mode: 'duplicate',
      dedupeKey,
      candidateId: open.id,
      referenceReceiptId: open.receipt_id,
      referenceContentHash: open.content_hash,
      evidenceKeys: keys,
      insertCandidate: false,
    };
  }

  const decided = store.db
    .prepare(
      "select c.id, c.receipt_id, c.status, r.content_hash from candidates c left join receipts r on r.receipt_id = c.receipt_id where c.dedupe_key = ? and c.project_id is ? and c.status in ('dismissed', 'accepted') order by c.updated_at desc, c.id desc limit 1",
    )
    .get(dedupeKey, projectId) as (CandidateRow & { status: string }) | undefined;

  if (!decided) {
    return {
      mode: 'new',
      dedupeKey,
      candidateId: randomUUID(),
      referenceReceiptId: null,
      referenceContentHash: null,
      evidenceKeys: keys,
      insertCandidate: true,
    };
  }

  if (decided.status === 'accepted') {
    return {
      mode: 'duplicate',
      dedupeKey,
      candidateId: decided.id,
      referenceReceiptId: decided.receipt_id,
      referenceContentHash: decided.content_hash,
      evidenceKeys: keys,
      insertCandidate: false,
    };
  }

  const knownRows = store.db
    .prepare('select source_key from candidate_evidence where candidate_id = ?')
    .all(decided.id) as Array<{ source_key: string }>;
  const known = new Set(knownRows.map((row) => row.source_key));
  const hasNewEvidence = keys.some((key) => !known.has(key));

  if (hasNewEvidence) {
    return {
      mode: 'reopen',
      dedupeKey,
      candidateId: randomUUID(),
      referenceReceiptId: decided.receipt_id,
      referenceContentHash: decided.content_hash,
      evidenceKeys: keys,
      insertCandidate: true,
    };
  }

  return {
    mode: 'duplicate',
    dedupeKey,
    candidateId: decided.id,
    referenceReceiptId: decided.receipt_id,
    referenceContentHash: decided.content_hash,
    evidenceKeys: keys,
    insertCandidate: false,
  };
}

export function insertCandidate(
  store: Store,
  rows: {
    id: string;
    projectId: string | null;
    dedupeKey: string;
    receiptId: string;
    statement: string;
    claimClass: string;
    createdAt: string;
  },
): void {
  store.db
    .prepare(
      "insert into candidates (id, project_id, dedupe_key, status, receipt_id, statement, claim_class, created_at, updated_at) values (?, ?, ?, 'open', ?, ?, ?, ?, ?)",
    )
    .run(
      rows.id,
      rows.projectId,
      rows.dedupeKey,
      rows.receiptId,
      rows.statement,
      rows.claimClass,
      rows.createdAt,
      rows.createdAt,
    );
}

export function recordCandidateEvidence(
  store: Store,
  candidateId: string,
  keys: readonly string[],
  createdAt: string,
): void {
  const insert = store.db.prepare(
    'insert or ignore into candidate_evidence (candidate_id, source_key, created_at) values (?, ?, ?)',
  );
  for (const key of keys) {
    insert.run(candidateId, key, createdAt);
  }
  store.db.prepare('update candidates set updated_at = ? where id = ?').run(createdAt, candidateId);
}

export function setCandidateStatus(
  store: Store,
  candidateId: string,
  status: 'accepted' | 'dismissed',
  updatedAt: string,
): void {
  store.db
    .prepare('update candidates set status = ?, updated_at = ? where id = ?')
    .run(status, updatedAt, candidateId);
}
