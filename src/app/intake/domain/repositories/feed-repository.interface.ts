import type {
  IFeedBatchEntity,
  IFeedRecordEntity,
  IFeedSourceKeyEntity,
  IUnitEntity,
} from '../entities/index.js';

/**
 * Feed normalizado: batches `air-feed/v1` y sus records.
 * La idempotencia de ingesta se apoya en `hasRecord` (identidad de origen).
 */
export interface IFeedRepository {
  hasRecord(source: IFeedSourceKeyEntity): boolean;
  saveBatch(
    batch: IFeedBatchEntity,
    records: readonly IFeedRecordEntity[],
    units: readonly IUnitEntity[],
  ): void;
  lastIngestAt(): string | null;
}
