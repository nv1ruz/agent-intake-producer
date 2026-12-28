import { randomUUID } from 'node:crypto';
import {
  type AirFeedDocument,
  type AirFeedRecord,
  computeAgentIntakeFeedCommitmentRoot,
} from '@nv1ruz/agent-intake-receipt';
import {
  validateAirFeedDocument,
  validateAirFeedRecord,
  verifyAirFeedCommitment,
} from '@nv1ruz/agent-intake-receipt/feed';
import { z } from 'zod';
import type { Identity } from '../auth.js';
import { logEvent } from '../log.js';
import type { Store } from '../store/db.js';
import { withWriteLock } from '../store/lock.js';
import { type SegmentRecord, segmentRecords } from '../units/segment.js';
import { type Envelope, fail, type Issue, ok, runTool } from './envelope.js';

const RefSchema = z.looseObject({
  system: z.string(),
  type: z.string(),
  id: z.string(),
});

const RecordSchema = z.looseObject({
  id: z.string(),
  source: RefSchema,
  occurred_at: z.string(),
  text: z.string(),
});

const InputSchema = z.looseObject({
  source: RefSchema,
  scope: z.looseObject({ project: RefSchema.optional() }).optional(),
  records: z.array(RecordSchema).min(1),
});

export type FeedIngestInput = z.infer<typeof InputSchema>;

export interface FeedIngestResult {
  batch_id: string | null;
  feed_id: string | null;
  root: string | null;
  record_count: number;
  accepted: number;
  duplicated: number;
}

function inputIssues(error: z.ZodError): Issue[] {
  return error.issues.map((issue) => ({
    code: 'input.invalid',
    message: issue.message,
    path: `/${issue.path.map(String).join('/')}`,
  }));
}

function sourceKey(record: AirFeedRecord): string {
  return `${record.source.system}\u0000${record.source.type}\u0000${record.source.id}`;
}

export async function feedIngest(
  store: Store,
  identity: Identity,
  rawInput: unknown,
): Promise<Envelope<FeedIngestResult>> {
  return runTool(identity, 'feed_ingest', () =>
    withWriteLock(async () => {
      const parsed = InputSchema.safeParse(rawInput);
      if (!parsed.success) return fail(inputIssues(parsed.error));
      const input = parsed.data;

      const issues: Issue[] = [];
      const validRecords: AirFeedRecord[] = [];
      input.records.forEach((record, index) => {
        const validation = validateAirFeedRecord(record);
        if (validation.ok) {
          validRecords.push(validation.record);
          return;
        }
        for (const issue of validation.issues) {
          issues.push({
            code: issue.code,
            message: issue.message,
            path: `/records/${index}${issue.path}`,
          });
        }
      });
      if (issues.length > 0) return fail(issues);

      const existing = store.db.prepare(
        'select 1 as found from records where source_system = ? and source_type = ? and source_id = ?',
      );
      const seenInCall = new Set<string>();
      const fresh: AirFeedRecord[] = [];
      let duplicated = 0;
      for (const record of validRecords) {
        const key = sourceKey(record);
        const alreadyStored = existing.get(
          record.source.system,
          record.source.type,
          record.source.id,
        );
        if (seenInCall.has(key) || alreadyStored) {
          duplicated += 1;
          continue;
        }
        seenInCall.add(key);
        fresh.push(record);
      }

      if (fresh.length === 0) {
        return ok({
          batch_id: null,
          feed_id: null,
          root: null,
          record_count: 0,
          accepted: 0,
          duplicated,
        });
      }

      const times = fresh.map((record) => Date.parse(record.occurred_at));
      if (times.some((time) => Number.isNaN(time))) {
        return fail({
          code: 'feed.occurred_at',
          message: 'occurred_at is not a valid timestamp',
          path: '/records',
        });
      }
      const minTime = Math.min(...times);
      const maxTime = Math.max(...times);

      const batchId = randomUUID();
      const feedId = `${input.source.system}:${input.source.id}:${batchId}`;
      const root = await computeAgentIntakeFeedCommitmentRoot(fresh);
      const document: AirFeedDocument = {
        schema_version: 'air-feed/v1',
        feed_id: feedId,
        source: input.source,
        ...(input.scope ? { scope: input.scope } : {}),
        window: {
          from: new Date(minTime).toISOString(),
          to: new Date(maxTime).toISOString(),
        },
        records: fresh,
        record_count: fresh.length,
        commitment: { algorithm: 'sha256', root, construction: 'air-feed-merkle/v1' },
      };

      const documentValidation = validateAirFeedDocument(document);
      if (!documentValidation.ok) {
        return fail(
          documentValidation.issues.map((issue) => ({
            code: issue.code,
            message: issue.message,
            path: issue.path,
          })),
        );
      }
      const commitmentValid = await verifyAirFeedCommitment(document);
      if (!commitmentValid) {
        return fail({
          code: 'feed.commitment_mismatch',
          message: 'recomputed feed commitment root does not match the document commitment',
        });
      }

      const now = new Date().toISOString();
      store.db.exec('begin');
      try {
        store.db
          .prepare(
            'insert into batches (id, feed_id, source_json, scope_json, window_json, record_count, root, document_json, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(
            batchId,
            feedId,
            JSON.stringify(input.source),
            JSON.stringify(input.scope ?? null),
            JSON.stringify(document.window),
            fresh.length,
            root,
            JSON.stringify(document),
            now,
          );
        const insertRecord = store.db.prepare(
          'insert into records (uid, batch_id, record_id, source_system, source_type, source_id, container_system, container_type, container_id, occurred_at, text, record_json, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        );
        const inserted: SegmentRecord[] = [];
        for (const record of fresh) {
          const uid = randomUUID();
          insertRecord.run(
            uid,
            batchId,
            record.id,
            record.source.system,
            record.source.type,
            record.source.id,
            record.container?.system ?? null,
            record.container?.type ?? null,
            record.container?.id ?? null,
            record.occurred_at,
            record.text,
            JSON.stringify(record),
            now,
          );
          inserted.push({ uid, record, projectId: input.scope?.project?.id ?? null });
        }

        const insertUnit = store.db.prepare(
          'insert into units (id, project_id, container_key, status, created_at, updated_at) values (?, ?, ?, ?, ?, ?)',
        );
        const insertUnitRecord = store.db.prepare(
          'insert into unit_records (unit_id, record_uid) values (?, ?)',
        );
        for (const unit of segmentRecords(inserted)) {
          insertUnit.run(unit.id, unit.projectId, unit.containerKey, 'pending', now, now);
          for (const entry of unit.records) {
            insertUnitRecord.run(unit.id, entry.uid);
          }
        }
        store.db.exec('commit');
      } catch (error) {
        store.db.exec('rollback');
        throw error;
      }

      logEvent('info', 'feed.ingested', {
        batch_id: batchId,
        feed_id: feedId,
        accepted: fresh.length,
        duplicated,
        actor: identity.id,
      });

      return ok({
        batch_id: batchId,
        feed_id: feedId,
        root,
        record_count: fresh.length,
        accepted: fresh.length,
        duplicated,
      });
    }),
  );
}
