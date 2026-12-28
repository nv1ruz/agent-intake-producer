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

interface CandidateRow {
  id: string;
  project_id: string | null;
  receipt_id: string;
  claim_class: string;
  created_at: string;
}

function evidenceKey(item: {
  kind: string;
  origin: string;
  ref?: unknown;
  excerpt?: string;
  summary: string;
}): string {
  const ref = item.ref as { system?: string; type?: string; id?: string } | undefined;
  const refKey = ref ? `${ref.system}:${ref.type}:${ref.id}` : '';
  return `${item.kind}\u0000${item.origin}\u0000${refKey}\u0000${item.excerpt ?? ''}`;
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

    const rows = (project
      ? store.db
          .prepare(
            "select id, project_id, receipt_id, claim_class, created_at from candidates where status = 'open' and project_id = ? order by created_at, id",
          )
          .all(project)
      : store.db
          .prepare(
            "select id, project_id, receipt_id, claim_class, created_at from candidates where status = 'open' order by created_at, id",
          )
          .all()) as unknown as CandidateRow[];

    const supporting = store.db.prepare(
      'select receipt_json from receipts where candidate_id = ? and parent_receipt_id is null order by created_at, receipt_id',
    );
    const receiptStmt = store.db.prepare('select receipt_json from receipts where receipt_id = ?');

    const candidates: CandidateSummary[] = [];
    for (const row of rows) {
      if (claimClass && row.claim_class !== claimClass) continue;
      const headRow = receiptStmt.get(row.receipt_id) as { receipt_json: string } | undefined;
      if (!headRow) continue;
      const head = JSON.parse(headRow.receipt_json) as AgentIntakeReceipt;

      const mentions = (supporting.all(row.id) as Array<{ receipt_json: string }>).map(
        (item) => JSON.parse(item.receipt_json) as AgentIntakeReceipt,
      );
      let mentionCount = 0;
      const seen = new Set<string>();
      const evidence: CandidateSummary['evidence'] = [];
      for (const receipt of mentions) {
        if (
          receipt.outcome.disposition !== 'candidate' &&
          receipt.outcome.disposition !== 'duplicate'
        )
          continue;
        mentionCount += 1;
        for (const item of receipt.evidence) {
          const key = evidenceKey(item);
          if (seen.has(key)) continue;
          seen.add(key);
          evidence.push({
            id: item.id,
            kind: item.kind,
            origin: item.origin,
            summary: item.summary,
            ...(item.ref ? { ref: item.ref } : {}),
            ...(item.excerpt ? { excerpt: item.excerpt } : {}),
          });
        }
      }

      candidates.push({
        receipt_id: row.receipt_id,
        title: head.outcome.candidate?.title ?? head.claim.statement,
        summary: head.outcome.candidate?.summary ?? head.claim.statement,
        class: head.claim.class,
        project: row.project_id,
        claim_level: head.outcome.claim_level ?? null,
        mentions: mentionCount,
        created_at: row.created_at,
        evidence,
      });
      if (candidates.length >= limit) break;
    }

    return ok({ candidates });
  });
}
