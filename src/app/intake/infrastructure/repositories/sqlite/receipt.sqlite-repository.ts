import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import type { IReceiptEntity } from '../../../domain/entities/index.js';
import type {
  ICandidateSupportingReceipt,
  IReceiptRepository,
} from '../../../domain/repositories/index.js';
import type { Store } from './store.js';

interface IReceiptRow {
  receipt_id: string;
  unit_id: string | null;
  parent_receipt_id: string | null;
  candidate_id: string | null;
  dedupe_key: string | null;
  project_id: string | null;
  claim_level: string | null;
  content_hash: string | null;
  receipt_json: string;
  created_at: string;
}

function toReceiptEntity(row: IReceiptRow): IReceiptEntity {
  return {
    receiptId: row.receipt_id,
    unitId: row.unit_id,
    parentReceiptId: row.parent_receipt_id,
    candidateId: row.candidate_id,
    dedupeKey: row.dedupe_key,
    projectId: row.project_id,
    claimLevel: row.claim_level,
    contentHash: row.content_hash,
    receipt: JSON.parse(row.receipt_json) as AgentIntakeReceipt,
    createdAt: row.created_at,
  };
}

/** Implementación sqlite del store append-only de recibos (triggers en `store.ts`). */
export class ReceiptSqliteRepository implements IReceiptRepository {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  public save(receipt: IReceiptEntity): void {
    this.store.db
      .prepare(
        'insert into receipts (receipt_id, unit_id, parent_receipt_id, candidate_id, dedupe_key, project_id, claim_level, content_hash, receipt_json, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        receipt.receiptId,
        receipt.unitId,
        receipt.parentReceiptId,
        receipt.candidateId,
        receipt.dedupeKey,
        receipt.projectId,
        receipt.claimLevel,
        receipt.contentHash,
        JSON.stringify(receipt.receipt),
        receipt.createdAt,
      );
  }

  public findById(receiptId: string): IReceiptEntity | null {
    const row = this.store.db
      .prepare(
        'select receipt_id, unit_id, parent_receipt_id, candidate_id, dedupe_key, project_id, claim_level, content_hash, receipt_json, created_at from receipts where receipt_id = ?',
      )
      .get(receiptId) as IReceiptRow | undefined;
    return row ? toReceiptEntity(row) : null;
  }

  public findByParentId(parentReceiptId: string): { receiptId: string } | null {
    const row = this.store.db
      .prepare('select receipt_id from receipts where parent_receipt_id = ? limit 1')
      .get(parentReceiptId) as { receipt_id: string } | undefined;
    return row ? { receiptId: row.receipt_id } : null;
  }

  public findByIds(receiptIds: readonly string[]): IReceiptEntity[] {
    if (receiptIds.length === 0) return [];
    const placeholders = receiptIds.map(() => '?').join(', ');
    const rows = this.store.db
      .prepare(
        `select receipt_id, unit_id, parent_receipt_id, candidate_id, dedupe_key, project_id, claim_level, content_hash, receipt_json, created_at from receipts where receipt_id in (${placeholders})`,
      )
      .all(...receiptIds) as unknown as IReceiptRow[];
    return rows.map(toReceiptEntity);
  }

  public listSupportingByCandidateIds(
    candidateIds: readonly string[],
  ): ICandidateSupportingReceipt[] {
    if (candidateIds.length === 0) return [];
    const placeholders = candidateIds.map(() => '?').join(', ');
    const rows = this.store.db
      .prepare(
        `select candidate_id, receipt_json from receipts where candidate_id in (${placeholders}) and parent_receipt_id is null order by created_at, receipt_id`,
      )
      .all(...candidateIds) as Array<{ candidate_id: string; receipt_json: string }>;
    return rows.map((row) => ({
      candidateId: row.candidate_id,
      receipt: JSON.parse(row.receipt_json) as AgentIntakeReceipt,
    }));
  }

  public count(): number {
    const row = this.store.db.prepare('select count(*) as n from receipts').get() as
      | { n: number }
      | undefined;
    return row?.n ?? 0;
  }
}
