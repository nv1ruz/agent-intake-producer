import { z } from 'zod';
import {
  EProcessStatus,
  type IProcessIssue,
  type IProcessResponse,
} from '../../../../../common/interfaces/index.js';
import type { IIntakeUseCases } from '../../../application/index.js';
import type {
  IFeedIngestPayloadDto,
  IUnitSubmitResultInputDto,
} from '../../../domain/dtos/index.js';
import type { IIdentityEntity } from '../../../domain/entities/index.js';
import { canUse, type ToolName } from './tool-catalog.js';

export interface Issue {
  code: string;
  message: string;
  path?: string;
}

export type Failure = { ok: false; issues: Issue[] };
export type Envelope<T extends object> = ({ ok: true } & T) | Failure;

export interface ToolSpec {
  description: string;
  inputShape: Record<string, z.ZodType>;
  invoke: (identity: IIdentityEntity, input: unknown) => Promise<Envelope<object>>;
}

const ENVELOPE_NOTE = 'Returns a JSON envelope: {ok:true, ...} or {ok:false, issues:[...]}.';
const CLAIM_CLASSES = ['bug', 'feature', 'question', 'docs_gap', 'incident'] as const;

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

const UnitTakeInputSchema = z.looseObject({
  project: z.string().min(1).optional(),
  lease_seconds: z.number().int().min(1).max(86400).optional(),
});

const ClaimRefSchema = z.looseObject({
  system: z.string().min(1),
  type: z.string().min(1),
  id: z.string().min(1),
});

const EvidenceInputSchema = z.looseObject({
  record_uid: z.string().min(1),
  excerpt: z.string().min(1),
});

const FindingInputSchema = z.looseObject({
  ref: ClaimRefSchema,
  note: z.string().min(1),
  symbol: z.string().min(1).optional(),
});

const ClaimInputSchema = z.looseObject({
  statement: z.string().min(1),
  class: z.enum(CLAIM_CLASSES),
  evidence: z.array(EvidenceInputSchema).min(1),
  verdict: z.enum(['located', 'absent', 'unclear']),
  findings: z.array(FindingInputSchema).optional(),
  missing: z.array(z.string().min(1)).optional(),
});

const NoiseInputSchema = z.looseObject({
  disposition: z.literal('noise'),
  summary: z.string().min(1),
  statement: z.string().min(1),
  class: z.enum(CLAIM_CLASSES),
});

const UnitSubmitResultSchema = z.union([
  NoiseInputSchema,
  z.looseObject({ claims: z.array(ClaimInputSchema).min(1) }),
]);

const UnitSubmitInputSchema = z.looseObject({
  lease_token: z.string().min(1),
  result: UnitSubmitResultSchema,
});

const CandidateListInputSchema = z.looseObject({
  project: z.string().min(1).optional(),
  class: z.enum(CLAIM_CLASSES).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

const CandidateDecideInputSchema = z.looseObject({
  receipt_id: z.string().min(1),
  decision: z.enum(['accepted', 'rejected']),
  notes: z.string().min(1).optional(),
});

const ReceiptGetInputSchema = z.looseObject({
  receipt_id: z.string().min(1),
});

function inputIssues(error: z.ZodError): Issue[] {
  return error.issues.map((issue) => ({
    code: 'input.invalid',
    message: issue.message,
    path: `/${issue.path.map(String).join('/')}`,
  }));
}

export function ok<T extends object>(data: T): { ok: true } & T {
  return { ...data, ok: true };
}

export function fail(issue: Issue | Issue[]): Failure {
  return { ok: false, issues: Array.isArray(issue) ? issue : [issue] };
}

export function toEnvelope<T extends object>(response: IProcessResponse<T>): Envelope<T> {
  if (response.status === EProcessStatus.SUCCESS) {
    return ok((response.data ?? {}) as T);
  }
  const issues: IProcessIssue[] =
    response.issues && response.issues.length > 0
      ? response.issues
      : [
          {
            code: response.status === EProcessStatus.ERROR ? 'internal' : 'invalid',
            message: response.message,
          },
        ];
  return fail(issues);
}

export async function runTool<T extends object>(
  identity: IIdentityEntity,
  tool: ToolName,
  handler: () => Promise<Envelope<T>> | Envelope<T>,
): Promise<Envelope<T>> {
  if (!canUse(identity.role, tool)) {
    return fail({
      code: 'auth.forbidden',
      message: `identity '${identity.id}' with role '${identity.role}' cannot call '${tool}'`,
    });
  }
  try {
    return await handler();
  } catch (error) {
    return fail({
      code: 'internal',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export function buildToolset(useCases: IIntakeUseCases): Record<ToolName, ToolSpec> {
  return {
    feed_ingest: {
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
    },
    unit_take: {
      description: `Lease the oldest pending unit (optionally for one project) and return its records and registered project. ${ENVELOPE_NOTE}`,
      inputShape: {
        project: z.string().optional(),
        lease_seconds: z.number().int().optional(),
      },
      invoke: (identity, input) =>
        runTool(identity, 'unit_take', async () => {
          const parsed = UnitTakeInputSchema.safeParse(input ?? {});
          if (!parsed.success) return fail(inputIssues(parsed.error));
          const response = await useCases.takeUnit.execute({ identity, ...parsed.data });
          return toEnvelope(response);
        }),
    },
    unit_submit: {
      description: `Submit the proposal for a leased unit: either {disposition:'noise', summary, statement, class} or {claims:[{statement, class, evidence:[{record_uid, excerpt}], verdict, findings, missing?}]}. The server verifies refs, composes, signs and stores receipts. ${ENVELOPE_NOTE}`,
      inputShape: {
        lease_token: z.string(),
        result: z.unknown(),
      },
      invoke: (identity, input) =>
        runTool(identity, 'unit_submit', async () => {
          const parsed = UnitSubmitInputSchema.safeParse(input);
          if (!parsed.success) return fail(inputIssues(parsed.error));
          const response = await useCases.submitUnit.execute({
            identity,
            lease_token: parsed.data.lease_token,
            result: parsed.data.result as unknown as IUnitSubmitResultInputDto,
          });
          return toEnvelope(response);
        }),
    },
    candidate_list: {
      description: `List open candidates (morning view) with title, class, project, claim level, mentions and evidence. ${ENVELOPE_NOTE}`,
      inputShape: {
        project: z.string().optional(),
        class: z.enum(['bug', 'feature', 'question', 'docs_gap', 'incident']).optional(),
        limit: z.number().int().optional(),
      },
      invoke: (identity, input) =>
        runTool(identity, 'candidate_list', async () => {
          const parsed = CandidateListInputSchema.safeParse(input ?? {});
          if (!parsed.success) return fail(inputIssues(parsed.error));
          const response = await useCases.listCandidates.execute({ identity, ...parsed.data });
          return toEnvelope(response);
        }),
    },
    candidate_decide: {
      description: `Record a human decision (accepted|rejected) on a candidate as a new signed receipt that supersedes it. Requires a human identity. ${ENVELOPE_NOTE}`,
      inputShape: {
        receipt_id: z.string(),
        decision: z.enum(['accepted', 'rejected']),
        notes: z.string().optional(),
      },
      invoke: (identity, input) =>
        runTool(identity, 'candidate_decide', async () => {
          const parsed = CandidateDecideInputSchema.safeParse(input);
          if (!parsed.success) return fail(inputIssues(parsed.error));
          const response = await useCases.decideCandidate.execute({
            identity,
            receipt_id: parsed.data.receipt_id,
            decision: parsed.data.decision,
            ...(parsed.data.notes ? { notes: parsed.data.notes } : {}),
          });
          return toEnvelope(response);
        }),
    },
    receipt_get: {
      description: `Return a stored AIR receipt verbatim, ready for offline air-verify. ${ENVELOPE_NOTE}`,
      inputShape: { receipt_id: z.string() },
      invoke: (identity, input) =>
        runTool(identity, 'receipt_get', async () => {
          const parsed = ReceiptGetInputSchema.safeParse(input);
          if (!parsed.success) return fail(inputIssues(parsed.error));
          const response = await useCases.getReceipt.execute({
            identity,
            receipt_id: parsed.data.receipt_id,
          });
          return toEnvelope(response);
        }),
    },
    status: {
      description: `Operational counters: pending/leased/done units, receipts, open candidates and last ingest time. ${ENVELOPE_NOTE}`,
      inputShape: {},
      invoke: (identity) =>
        runTool(identity, 'status', async () => {
          const response = await useCases.getStatus.execute({ identity });
          return toEnvelope(response);
        }),
    },
  };
}
