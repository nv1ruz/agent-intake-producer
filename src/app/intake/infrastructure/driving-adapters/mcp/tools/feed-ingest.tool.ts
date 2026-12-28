import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import type { IFeedIngestPayloadDto } from '../../../../domain/dtos/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';

const RefSchema = z.looseObject({
  system: z.string(),
  type: z.string(),
  id: z.string(),
});

const FeedRecordSchema = z.looseObject({
  id: z.string(),
  source: RefSchema,
  occurred_at: z.string(),
  text: z.string(),
});

const FeedIngestInputSchema = z.looseObject({
  source: RefSchema,
  scope: z.looseObject({ project: RefSchema.optional() }).optional(),
  records: z.array(FeedRecordSchema).min(1),
});

export function createFeedIngestTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: `Ingest records of one channel into the feed: validates them against air-feed/v1, builds a committed batch, stores records and groups them into units. Idempotent by record source identity. ${ENVELOPE_NOTE}`,
    inputShape: {
      source: z.unknown(),
      scope: z.unknown().optional(),
      records: z.array(z.unknown()),
    },
    invoke: (identity, input) =>
      runTool(identity, 'feed_ingest', async () => {
        const parsed = FeedIngestInputSchema.safeParse(input);
        if (!parsed.success) return fail(inputIssues(parsed.error));
        const data = parsed.data;
        const response = await useCases.ingestFeed.execute({
          identity,
          source: data.source as IFeedIngestPayloadDto['source'],
          ...(data.scope ? { scope: data.scope as IFeedIngestPayloadDto['scope'] } : {}),
          records: data.records,
        });
        return toEnvelope(response);
      }),
  };
}
