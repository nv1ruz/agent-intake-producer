import type {
  AgentIntakeFeedCommitment,
  AirFeedDocument,
  AirFeedRecord,
} from '@nv1ruz/agent-intake-receipt';
import type {
  ILeasedUnitEntity,
  IUnitRecordEntryEntity,
  IUnitRecordWithUidEntity,
  UnitStatus,
} from '../../../domain/entities/index.js';
import type { IUnitRepository } from '../../../domain/repositories/index.js';
import type { Store } from './store.js';

interface IUnitRecordEntryRow {
  uid: string;
  record_json: string;
  document_json: string;
  batch_created_at: string;
}

/** Repositorio sqlite de unidades y leases (claim por CAS, expiración por TTL). */
export class UnitSqliteRepository implements IUnitRepository {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  public releaseExpiredLeases(nowIso: string): void {
    this.store.db
      .prepare(
        "update units set status = 'pending', lease_token = null, leased_by = null, lease_expires_at = null, updated_at = ? where status = 'leased' and lease_expires_at is not null and lease_expires_at <= ?",
      )
      .run(nowIso, nowIso);
  }

  public findNextPendingUnitId(project: string | null): string | null {
    const row = project
      ? (this.store.db
          .prepare(
            "select id from units where status = 'pending' and project_id = ? order by created_at, id limit 1",
          )
          .get(project) as { id: string } | undefined)
      : (this.store.db
          .prepare("select id from units where status = 'pending' order by created_at, id limit 1")
          .get() as { id: string } | undefined);
    return row?.id ?? null;
  }

  public claimUnit(
    unitId: string,
    leaseToken: string,
    leasedBy: string,
    expiresAt: string,
    nowIso: string,
  ): boolean {
    const result = this.store.db
      .prepare(
        "update units set status = 'leased', lease_token = ?, leased_by = ?, lease_expires_at = ?, updated_at = ? where id = ? and status = 'pending'",
      )
      .run(leaseToken, leasedBy, expiresAt, nowIso, unitId);
    return Number(result.changes) === 1;
  }

  public findUnitById(unitId: string): { id: string; projectId: string | null } | null {
    const row = this.store.db
      .prepare('select id, project_id from units where id = ?')
      .get(unitId) as { id: string; project_id: string | null } | undefined;
    if (!row) return null;
    return { id: row.id, projectId: row.project_id };
  }

  public listUnitRecordsForTake(unitId: string): IUnitRecordWithUidEntity[] {
    const rows = this.store.db
      .prepare(
        'select r.uid, r.record_json from unit_records ur join records r on r.uid = ur.record_uid where ur.unit_id = ? order by r.occurred_at, r.uid',
      )
      .all(unitId) as Array<{ uid: string; record_json: string }>;
    return rows.map((row) => ({
      uid: row.uid,
      record: JSON.parse(row.record_json) as AirFeedRecord,
    }));
  }

  public findLeasedUnitByToken(leaseToken: string): ILeasedUnitEntity | null {
    const row = this.store.db
      .prepare(
        "select id, project_id, lease_expires_at, updated_at from units where lease_token = ? and status = 'leased'",
      )
      .get(leaseToken) as
      | {
          id: string;
          project_id: string | null;
          lease_expires_at: string | null;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      projectId: row.project_id,
      leaseExpiresAt: row.lease_expires_at,
      updatedAt: row.updated_at,
    };
  }

  public listUnitRecordEntries(unitId: string): IUnitRecordEntryEntity[] {
    const rows = this.store.db
      .prepare(
        'select r.uid, r.record_json, b.document_json, b.created_at as batch_created_at from unit_records ur join records r on r.uid = ur.record_uid join batches b on b.id = r.batch_id where ur.unit_id = ? order by r.occurred_at, r.uid',
      )
      .all(unitId) as unknown as IUnitRecordEntryRow[];
    return rows.map((row) => {
      // El commitment se deriva del documento validado al ingestar: reconstruirlo
      // con constantes locales derivaría en silencio si el contrato cambia.
      const document = JSON.parse(row.document_json) as AirFeedDocument;
      const feedCommitment: AgentIntakeFeedCommitment = {
        feed_id: document.feed_id,
        algorithm: document.commitment.algorithm,
        root: document.commitment.root,
        ...(document.commitment.construction
          ? { construction: document.commitment.construction }
          : {}),
        record_count: document.record_count,
        committed_at: row.batch_created_at,
      };
      return {
        uid: row.uid,
        record: JSON.parse(row.record_json) as AirFeedRecord,
        feedCommitment,
      };
    });
  }

  public completeUnit(unitId: string, leaseToken: string, updatedAt: string): boolean {
    const result = this.store.db
      .prepare(
        "update units set status = 'done', lease_token = null, leased_by = null, lease_expires_at = null, updated_at = ? where id = ? and lease_token = ?",
      )
      .run(updatedAt, unitId, leaseToken);
    return Number(result.changes) === 1;
  }

  public countByStatus(status: UnitStatus): number {
    const row = this.store.db
      .prepare('select count(*) as n from units where status = ?')
      .get(status) as { n: number } | undefined;
    return row?.n ?? 0;
  }
}
