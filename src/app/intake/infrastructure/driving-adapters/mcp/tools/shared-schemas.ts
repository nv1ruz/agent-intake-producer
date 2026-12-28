import { z } from 'zod';

/** Clases de claim del contrato, para enums de zod. */
export const CLAIM_CLASSES = ['bug', 'feature', 'question', 'docs_gap', 'incident'] as const;
/** Veredictos de investigación admitidos. */
export const CLAIM_VERDICTS = ['located', 'absent', 'unclear'] as const;
/** Tipos de actor AIR. */
export const ACTOR_TYPES = ['agent', 'service', 'human', 'team', 'system', 'other'] as const;
/** Codificaciones de digest admitidas. */
export const DIGEST_ENCODINGS = ['hex', 'base64', 'base64url'] as const;

// Límites tomados del contrato AIR (`air-feed/v1` y `agent-intake-receipt/v1.0`):
// el validador del paquete sigue siendo la autoridad final; estos schemas
// describen la misma forma para que el cliente MCP la descubra completa.
const NON_BLANK = /\S/;

/** String AIR corto: 1..512 con al menos un carácter no blanco. */
export const ShortStringSchema = z.string().min(1).max(512).regex(NON_BLANK);
/** String AIR largo: 1..20000 con al menos un carácter no blanco. */
export const LongStringSchema = z.string().min(1).max(20000).regex(NON_BLANK);
/** Identificador AIR: 1..512 con al menos un carácter no blanco. */
export const IdSchema = z.string().min(1).max(512).regex(NON_BLANK);
/** Timestamp RFC 3339, con `Z` u offset. */
export const TimestampSchema = z.iso.datetime({ offset: true });
/** Objeto JSON libre (claves string). */
export const MetadataSchema = z.record(z.string(), z.unknown());

/** Digest de contenido (`algorithm`, `value`, `encoding?`). */
export const DigestSchema = z
  .strictObject({
    algorithm: ShortStringSchema.describe('Digest algorithm, e.g. sha256.'),
    value: z.string().min(1).max(8192).describe('Digest value in the declared encoding.'),
    encoding: z.enum(DIGEST_ENCODINGS).optional().describe('Encoding of value; hex when omitted.'),
  })
  .describe('Content digest attached to a reference or record.');

/** `AgentIntakeExternalReference` de AIR. */
export const ExternalReferenceSchema = z
  .strictObject({
    system: ShortStringSchema.describe(
      'Owning namespace or protocol, e.g. discord, email, git, github.',
    ),
    type: ShortStringSchema.describe('Reference kind inside the namespace, e.g. message, file.'),
    id: IdSchema.describe(
      'Identifier inside the namespace, e.g. message id or repository-relative file path.',
    ),
    uri: z
      .string()
      .min(1)
      .max(8192)
      .optional()
      .describe('Optional URI pointing at the referenced artifact.'),
    version: ShortStringSchema.optional().describe(
      'Version the reference points at; for git findings, the commit sha.',
    ),
    digest: DigestSchema.optional().describe('Optional digest of the referenced content.'),
    metadata: MetadataSchema.optional().describe('Optional extra metadata for the reference.'),
  })
  .describe('Reference to an artifact in a system of record.');

/** `AirFeedRecordLinks` de `air-feed/v1`. */
export const FeedRecordLinksSchema = z
  .strictObject({
    reply_to: IdSchema.optional().describe('Record id this record replies to, inside the batch.'),
    thread: IdSchema.optional().describe('Record id of the thread this record belongs to.'),
  })
  .describe('Links between records of the same batch.');

/** Autor del record según el contrato del feed. */
export const FeedAuthorSchema = z
  .strictObject({
    type: z.enum(ACTOR_TYPES).describe('Actor kind: human, agent, service, team, system or other.'),
    id: IdSchema.describe('Stable identifier of the author in its own system.'),
    display_name: ShortStringSchema.optional().describe('Optional human-readable author name.'),
    metadata: MetadataSchema.optional().describe('Optional extra metadata about the author.'),
  })
  .describe('Who wrote the record.');

/** `AirFeedRecord` de `air-feed/v1`. */
export const FeedRecordSchema = z
  .strictObject({
    id: IdSchema.describe('Unique record id inside the batch.'),
    source: ExternalReferenceSchema.describe('Reference to this exact record in its origin.'),
    container: ExternalReferenceSchema.optional().describe(
      'Channel, thread, mailbox or stream the record lives in.',
    ),
    author: FeedAuthorSchema.optional().describe('Author of the record.'),
    occurred_at: TimestampSchema.describe(
      'RFC 3339 timestamp of the observation; carries its own offset or Z.',
    ),
    text: LongStringSchema.describe('Plain text of the observation; claims are never put here.'),
    kind: ShortStringSchema.optional().describe(
      'Record kind, e.g. message, log_line, email, ticket_comment.',
    ),
    links: FeedRecordLinksSchema.optional().describe('Links to other records of the batch.'),
    refs: z
      .array(ExternalReferenceSchema)
      .max(1000)
      .optional()
      .describe('Additional references the record points at.'),
    digest: DigestSchema.optional().describe('Optional digest of the record text.'),
    metadata: MetadataSchema.optional().describe('Optional source-specific metadata.'),
  })
  .describe('One observed unit, normalized and uninterpreted: no claim, no class, no judgment.');

/** `AirFeedScope` de `air-feed/v1`. */
export const FeedScopeSchema = z
  .strictObject({
    project: ExternalReferenceSchema.optional().describe(
      'Project the batch belongs to; its id selects the repository used for investigation.',
    ),
    note: LongStringSchema.optional().describe('Free-form note about the scope.'),
    metadata: MetadataSchema.optional().describe('Optional extra scope metadata.'),
  })
  .describe('What the batch covers; project scope decides which repo verifies findings.');
