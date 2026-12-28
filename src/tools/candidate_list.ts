import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import { z } from 'zod';
import type { Identity } from '../auth.js';
import type { Store } from '../store/db.js';
import { type Envelope, fail, ok, runTool } from './envelope.js';

const CLAIM_CLASSES = ['bug', 'feature', 'question', 'docs_gap', 'incident'] as const;
const DEFAULT_LIMIT = 50;

const InputSchema = z.looseObject({
  project: z.string().min(1).optional(),
  class: z.enum(CLAIM_CLASSES).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export type CandidateListInput = z.infer<typeof InputSchema>;

export interface CandidateSummary {
  receipt_id: string;
  title: string;
  summary: string;
  class: string;
  project: string | null;
  claim_level: string | null;
  mentions: number;
  created_at: string;
  evidence: Array<{
    id: string;
    kind: string;
    origin: string;
    summary: string;
    ref?: unknown;
    excerpt?: string;
  }>;
}

export interface CandidateListResult {
  candidates: CandidateSummary[];
}

interface ReceiptRow {
  receipt_id: string;
  receipt_json: string;
  created_at: string;
  project_id: string | null;
}

export async function candidateList(
  store: Store,
  identity: Identity,
  rawInput: unknown,
): Promise<Envelope<CandidateListResult>> {
  return runTool(identity, 'candidate_list', async () => {
    const parsed = InputSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return fail(
        parsed.error.issues.map((issue) => ({
          code: 'input.invalid',
          message: issue.message,
          path: `/${issue.path.map(String).join('/')}`,
        })),
      );
    }
    const { project, class: claimClass, limit = DEFAULT_LIMIT } = parsed.data;

    const rows = store.db
      .prepare(
        'select r.receipt_id, r.receipt_json, r.created_at, u.project_id from receipts r left join units u on u.id = r.unit_id where r.parent_receipt_id is null and not exists (select 1 from receipts d where d.parent_receipt_id = r.receipt_id) order by r.created_at, r.receipt_id',
      )
      .all() as unknown as ReceiptRow[];

    const candidates: CandidateSummary[] = [];
    for (const row of rows) {
      const receipt = JSON.parse(row.receipt_json) as AgentIntakeReceipt;
      if (receipt.outcome.disposition !== 'candidate') continue;
      if (receipt.outcome.acceptance) continue;
      if (project && row.project_id !== project) continue;
      if (claimClass && receipt.claim.class !== claimClass) continue;

      candidates.push({
        receipt_id: receipt.receipt_id,
        title: receipt.outcome.candidate?.title ?? receipt.claim.statement,
        summary: receipt.outcome.candidate?.summary ?? receipt.claim.statement,
        class: receipt.claim.class,
        project: row.project_id,
        claim_level: receipt.outcome.claim_level ?? null,
        mentions: 1,
        created_at: row.created_at,
        evidence: receipt.evidence.map((item) => ({
          id: item.id,
          kind: item.kind,
          origin: item.origin,
          summary: item.summary,
          ...(item.ref ? { ref: item.ref } : {}),
          ...(item.excerpt ? { excerpt: item.excerpt } : {}),
        })),
      });
      if (candidates.length >= limit) break;
    }

    return ok({ candidates });
  });
}
