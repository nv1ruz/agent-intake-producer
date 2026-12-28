/** Tool `feed_ingest`: valida records contra `air-feed/v1` y arma el batch comprometido. El schema es la única fuente de verdad y se expone al cliente MCP. */
import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import { ExternalReferenceSchema, FeedRecordSchema, FeedScopeSchema } from './shared-schemas.js';

export const FeedIngestInputSchema = z.strictObject({
  source: ExternalReferenceSchema.describe(
    'Source of the batch, e.g. the Discord channel or mailbox being ingested.',
  ),
  scope: FeedScopeSchema.optional().describe(
    'Optional scope of the batch, including the project it belongs to.',
  ),
  records: z
    .array(FeedRecordSchema)
    .min(1)
    .max(10000)
    .describe(
      'Records observed in the source; at least one. Records already stored (by source identity) are skipped.',
    ),
});

export const FEED_INGEST_DESCRIPTION = `Ingest records of one channel into the feed: validates them against air-feed/v1, builds a committed batch, stores records and groups them into units. Idempotent by record source identity. ${ENVELOPE_NOTE}`;

export function createFeedIngestTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: FEED_INGEST_DESCRIPTION,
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
