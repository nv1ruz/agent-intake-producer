import type { AirFeedRecord } from '@nv1ruz/agent-intake-receipt';
import type { ISegmentRecordEntity, IUnitDraftEntity } from '../entities/index.js';

/** Maximum gap between unlinked records of the same container to share a unit. */
export const TEMPORAL_BUCKET_GAP_MS = 60 * 60 * 1000;

function containerKey(record: AirFeedRecord): string | null {
  if (!record.container) return null;
  return `${record.container.system}:${record.container.type}:${record.container.id}`;
}

function timeOf(record: ISegmentRecordEntity): number {
  return Date.parse(record.record.occurred_at);
}

export class SegmentRecordsService {
  private readonly generateId: () => string;

  constructor(generateId: () => string) {
    this.generateId = generateId;
  }

  /**
   * Groups the records of one batch into units.
   *
   * Records linked by `links.thread` / `links.reply_to` join the same unit even
   * across time. Unlinked records are grouped by container and split whenever
   * the gap between consecutive records exceeds `gapMs`.
   */
  public segment(
    records: readonly ISegmentRecordEntity[],
    gapMs: number = TEMPORAL_BUCKET_GAP_MS,
  ): IUnitDraftEntity[] {
    const parent = records.map((_, index) => index);
    const find = (index: number): number => {
      let current = index;
      while (parent[current] !== current) {
        const grandParent = parent[parent[current] as number] as number;
        parent[current] = grandParent;
        current = grandParent;
      }
      return current;
    };
    const union = (a: number, b: number): void => {
      const rootA = find(a);
      const rootB = find(b);
      if (rootA !== rootB) parent[rootB] = rootA;
    };

    const byRecordId = new Map<string, number>();
    records.forEach((entry, index) => {
      if (!byRecordId.has(entry.record.id)) byRecordId.set(entry.record.id, index);
    });

    const linked = new Set<number>();
    const threadAnchors = new Map<string, number>();
    const missingReplyAnchors = new Map<string, number>();

    records.forEach((entry, index) => {
      const thread = entry.record.links?.thread;
      const replyTo = entry.record.links?.reply_to;

      if (thread) {
        linked.add(index);
        const anchor = threadAnchors.get(thread);
        if (anchor !== undefined) union(index, anchor);
        else threadAnchors.set(thread, index);
        const target = byRecordId.get(thread);
        if (target !== undefined) {
          linked.add(target);
          union(index, target);
        }
      }

      if (replyTo) {
        linked.add(index);
        const target = byRecordId.get(replyTo);
        if (target !== undefined) {
          linked.add(target);
          union(index, target);
        } else {
          const anchor = missingReplyAnchors.get(replyTo);
          if (anchor !== undefined) union(index, anchor);
          else missingReplyAnchors.set(replyTo, index);
        }
      }
    });

    const buckets = new Map<string, number[]>();
    records.forEach((entry, index) => {
      if (linked.has(index)) return;
      const key = `${containerKey(entry.record) ?? 'no-container'}\u0000${entry.projectId ?? ''}`;
      const bucket = buckets.get(key) ?? [];
      bucket.push(index);
      buckets.set(key, bucket);
    });

    for (const indices of buckets.values()) {
      indices.sort((a, b) => {
        const diff =
          timeOf(records[a] as ISegmentRecordEntity) - timeOf(records[b] as ISegmentRecordEntity);
        if (diff !== 0) return diff;
        return (records[a] as ISegmentRecordEntity).uid.localeCompare(
          (records[b] as ISegmentRecordEntity).uid,
        );
      });
      let previous: number | null = null;
      for (const index of indices) {
        if (previous !== null) {
          const gap =
            timeOf(records[index] as ISegmentRecordEntity) -
            timeOf(records[previous] as ISegmentRecordEntity);
          if (gap <= gapMs) union(previous, index);
        }
        previous = index;
      }
    }

    const groups = new Map<number, ISegmentRecordEntity[]>();
    records.forEach((entry, index) => {
      const root = find(index);
      const group = groups.get(root) ?? [];
      group.push(entry);
      groups.set(root, group);
    });

    return [...groups.values()].map((group) => {
      const sorted = [...group].sort((a, b) => {
        const diff = timeOf(a) - timeOf(b);
        if (diff !== 0) return diff;
        return a.uid.localeCompare(b.uid);
      });
      const first = sorted[0] as ISegmentRecordEntity;
      return {
        id: this.generateId(),
        projectId: first.projectId,
        containerKey: containerKey(first.record),
        records: sorted,
      };
    });
  }
}
