import type {
  IFeedBatchEntity,
  IFeedRecordEntity,
  IFeedSourceKeyEntity,
  IUnitEntity,
} from '../entities/index.js';

export interface IFeedRepository {
  hasRecord(source: IFeedSourceKeyEntity): boolean;
  saveBatch(
    batch: IFeedBatchEntity,
    records: readonly IFeedRecordEntity[],
    units: readonly IUnitEntity[],
  ): void;
  lastIngestAt(): string | null;
}
