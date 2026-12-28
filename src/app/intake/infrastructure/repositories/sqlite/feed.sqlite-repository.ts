import type {
  IFeedBatchEntity,
  IFeedRecordEntity,
  IFeedSourceKeyEntity,
  IUnitEntity,
} from '../../../domain/entities/index.js';
import type { IFeedRepository } from '../../../domain/repositories/index.js';
import type { Store } from './store.js';

export class FeedSqliteRepository implements IFeedRepository {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  public hasRecord(source: IFeedSourceKeyEntity): boolean {
    const row = this.store.db
      .prepare(
        'select 1 as found from records where source_system = ? and source_type = ? and source_id = ?',
      )
      .get(source.system, source.type, source.id);
    return Boolean(row);
  }

  public saveBatch(
    batch: IFeedBatchEntity,
    records: readonly IFeedRecordEntity[],
    units: readonly IUnitEntity[],
  ): void {
    const db = this.store.db;
    db.exec('begin');
    try {
      db.prepare(
        'insert into batches (id, feed_id, source_json, scope_json, window_json, record_count, root, document_json, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        batch.id,
        batch.feedId,
        JSON.stringify(batch.source),
        JSON.stringify(batch.scope),
        JSON.stringify(batch.window),
        batch.recordCount,
        batch.root,
        JSON.stringify(batch.document),
        batch.createdAt,
      );
      const insertRecord = db.prepare(
        'insert into records (uid, batch_id, record_id, source_system, source_type, source_id, container_system, container_type, container_id, occurred_at, text, record_json, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const record of records) {
        insertRecord.run(
          record.uid,
          batch.id,
          record.recordId,
          record.sourceSystem,
          record.sourceType,
          record.sourceId,
          record.containerSystem,
          record.containerType,
          record.containerId,
          record.occurredAt,
          record.text,
          JSON.stringify(record.record),
          record.createdAt,
        );
      }
      const insertUnit = db.prepare(
        'insert into units (id, project_id, container_key, status, created_at, updated_at) values (?, ?, ?, ?, ?, ?)',
      );
      const insertUnitRecord = db.prepare(
        'insert into unit_records (unit_id, record_uid) values (?, ?)',
      );
      for (const unit of units) {
        insertUnit.run(
          unit.id,
          unit.projectId,
          unit.containerKey,
          'pending',
          batch.createdAt,
          batch.createdAt,
        );
        for (const entry of unit.records) {
          insertUnitRecord.run(unit.id, entry.uid);
        }
      }
      db.exec('commit');
    } catch (error) {
      db.exec('rollback');
      throw error;
    }
  }

  public lastIngestAt(): string | null {
    const row = this.store.db.prepare('select max(created_at) as at from batches').get() as
      | { at: string | null }
      | undefined;
    return row?.at ?? null;
  }
}
