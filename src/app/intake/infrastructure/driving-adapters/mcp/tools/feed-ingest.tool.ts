import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import { ExternalReferenceSchema, FeedRecordSchema, FeedScopeSchema } from './shared-schemas.js';

export const FeedIngestInputSchema = z.strictObject({
  source: ExternalReferenceSchema,
  scope: FeedScopeSchema.optional(),
  records: z.array(FeedRecordSchema).min(1).max(10000),
});

export function createFeedIngestTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: `Ingest records of one channel into the feed: validates them against air-feed/v1, builds a committed batch, stores records and groups them into units. Idempotent by record source identity. ${ENVELOPE_NOTE}`,
    inputShape: FeedIngestInputSchema.shape,
    invoke: (identity, input) =>
      runTool(identity, 'feed_ingest', async () => {
        const parsed = FeedIngestInputSchema.safeParse(input);
        if (!parsed.success) return fail(inputIssues(parsed.error));
        const response = await useCases.ingestFeed.execute({
          identity,
          source: parsed.data.source,
          ...(parsed.data.scope ? { scope: parsed.data.scope } : {}),
          records: parsed.data.records,
        });
        return toEnvelope(response);
      }),
  };
}
