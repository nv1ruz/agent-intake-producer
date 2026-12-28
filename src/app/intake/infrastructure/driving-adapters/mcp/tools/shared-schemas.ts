import { z } from 'zod';

export const CLAIM_CLASSES = ['bug', 'feature', 'question', 'docs_gap', 'incident'] as const;
export const CLAIM_VERDICTS = ['located', 'absent', 'unclear'] as const;
export const ACTOR_TYPES = ['agent', 'service', 'human', 'team', 'system', 'other'] as const;
export const DIGEST_ENCODINGS = ['hex', 'base64', 'base64url'] as const;

// Límites tomados del contrato AIR (`air-feed/v1` y `agent-intake-receipt/v1.0`):
// el validador del paquete sigue siendo la autoridad final; estos schemas
// describen la misma forma para que el cliente MCP la descubra completa.
const NON_BLANK = /\S/;

export const ShortStringSchema = z.string().min(1).max(512).regex(NON_BLANK);
export const LongStringSchema = z.string().min(1).max(20000).regex(NON_BLANK);
export const IdSchema = z.string().min(1).max(512).regex(NON_BLANK);
export const TimestampSchema = z.iso.datetime({ offset: true });
export const MetadataSchema = z.record(z.string(), z.unknown());

export const DigestSchema = z.strictObject({
  algorithm: ShortStringSchema,
  value: z.string().min(1).max(8192),
  encoding: z.enum(DIGEST_ENCODINGS).optional(),
});

/** `AgentIntakeExternalReference` de AIR. */
export const ExternalReferenceSchema = z.strictObject({
  system: ShortStringSchema,
  type: ShortStringSchema,
  id: IdSchema,
  uri: z.string().min(1).max(8192).optional(),
  version: ShortStringSchema.optional(),
  digest: DigestSchema.optional(),
  metadata: MetadataSchema.optional(),
});

/** `AirFeedRecord` de `air-feed/v1`. */
export const FeedRecordLinksSchema = z.strictObject({
  reply_to: IdSchema.optional(),
  thread: IdSchema.optional(),
});

export const FeedAuthorSchema = z.strictObject({
  type: z.enum(ACTOR_TYPES),
  id: IdSchema,
  display_name: ShortStringSchema.optional(),
  metadata: MetadataSchema.optional(),
});

export const FeedRecordSchema = z.strictObject({
  id: IdSchema,
  source: ExternalReferenceSchema,
  container: ExternalReferenceSchema.optional(),
  author: FeedAuthorSchema.optional(),
  occurred_at: TimestampSchema,
  text: LongStringSchema,
  kind: ShortStringSchema.optional(),
  links: FeedRecordLinksSchema.optional(),
  refs: z.array(ExternalReferenceSchema).max(1000).optional(),
  digest: DigestSchema.optional(),
  metadata: MetadataSchema.optional(),
});

/** `AirFeedScope` de `air-feed/v1`. */
export const FeedScopeSchema = z.strictObject({
  project: ExternalReferenceSchema.optional(),
  note: LongStringSchema.optional(),
  metadata: MetadataSchema.optional(),
});
