import { randomUUID } from 'node:crypto';
import {
  type AgentIntakeClaimClass,
  type AgentIntakeFeedCommitment,
  type AgentIntakeReceipt,
  type AirFeedRecord,
  validateAgentIntakeReceipt,
} from '@nv1ruz/agent-intake-receipt';
import { z } from 'zod';
import {
  type ClaimDraft,
  composeClaimReceipt,
  composeNoiseReceipt,
  type UnitRecordEntry,
} from '../air/compose.js';
import { checkFindingRef } from '../air/ref_check.js';
import { signAirReceipt } from '../air/sign.js';
import type { ReceiptSigner } from '../air/signer.js';
import type { Identity } from '../auth.js';
import {
  type DedupePlan,
  insertCandidate,
  recordCandidateEvidence,
  resolveDedupe,
  sourceKey,
} from '../candidates/state.js';
import { logEvent } from '../log.js';
import type { Store } from '../store/db.js';
import { withWriteLock } from '../store/lock.js';
import { type Envelope, fail, type Issue, ok, runTool } from './envelope.js';

const CLAIM_CLASSES = ['bug', 'feature', 'question', 'docs_gap', 'incident'] as const;

const RefSchema = z.looseObject({
  system: z.string().min(1),
  type: z.string().min(1),
  id: z.string().min(1),
});

const EvidenceInputSchema = z.looseObject({
  record_uid: z.string().min(1),
  excerpt: z.string().min(1),
});

const FindingInputSchema = z.looseObject({
  ref: RefSchema,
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

const ResultSchema = z.union([
  NoiseInputSchema,
  z.looseObject({ claims: z.array(ClaimInputSchema).min(1) }),
]);

const InputSchema = z.looseObject({
  lease_token: z.string().min(1),
  result: ResultSchema,
});

type ClaimInput = z.infer<typeof ClaimInputSchema>;

export type UnitSubmitInput = z.infer<typeof InputSchema>;

export interface UnitSubmitReceiptSummary {
  receipt_id: string;
  claim_level: string | null;
  content_hash: string;
}

export interface UnitSubmitResult {
  receipts: UnitSubmitReceiptSummary[];
}

interface UnitRecordRow {
  uid: string;
  record_json: string;
  feed_id: string;
  root: string;
  record_count: number;
  batch_created_at: string;
}

function loadUnitRecords(store: Store, unitId: string): UnitRecordEntry[] {
  const rows = store.db
    .prepare(
      'select r.uid, r.record_json, b.feed_id, b.root, b.record_count, b.created_at as batch_created_at from unit_records ur join records r on r.uid = ur.record_uid join batches b on b.id = r.batch_id where ur.unit_id = ? order by r.occurred_at, r.uid',
    )
    .all(unitId) as unknown as UnitRecordRow[];

  return rows.map((row) => {
    const feedCommitment: AgentIntakeFeedCommitment = {
      feed_id: row.feed_id,
      algorithm: 'sha256',
      root: row.root,
      construction: 'air-feed-merkle/v1',
      record_count: row.record_count,
      committed_at: row.batch_created_at,
    };
    return {
      uid: row.uid,
      record: JSON.parse(row.record_json) as AirFeedRecord,
      feedCommitment,
    };
  });
}

function earlierIso(a: string, b: string): string {
  if (a <= b) return a;
  return b;
}

function validationIssues(receipt: AgentIntakeReceipt): Issue[] {
  const result = validateAgentIntakeReceipt(receipt);
  if (result.ok) return [];
  return result.issues.map((issue) => ({
    code: issue.code,
    message: issue.message,
    path: issue.path,
  }));
}

export function createUnitSubmit(store: Store, signer: ReceiptSigner) {
  return async function unitSubmit(
    identity: Identity,
    rawInput: unknown,
  ): Promise<Envelope<UnitSubmitResult>> {
    return runTool(identity, 'unit_submit', () =>
      withWriteLock(async () => {
        const parsed = InputSchema.safeParse(rawInput);
        if (!parsed.success) {
          return fail(
            parsed.error.issues.map((issue) => ({
              code: 'input.invalid',
              message: issue.message,
              path: `/${issue.path.map(String).join('/')}`,
            })),
          );
        }

        const { lease_token: leaseToken, result } = parsed.data;
        const now = new Date();
        const issuedAt = now.toISOString();

        const unit = store.db
          .prepare(
            "select id, project_id, lease_expires_at, updated_at from units where lease_token = ? and status = 'leased'",
          )
          .get(leaseToken) as
          | {
              id: string;
              project_id: string | null;
              lease_expires_at: string | null;
              updated_at: string;
            }
          | undefined;
        if (!unit) {
          return fail({
            code: 'lease.invalid',
            message: 'lease token does not match a leased unit',
          });
        }
        if (unit.lease_expires_at && unit.lease_expires_at <= issuedAt) {
          return fail({
            code: 'lease.expired',
            message: 'the unit lease has expired; take the unit again',
          });
        }

        const unitRecords = loadUnitRecords(store, unit.id);
        const recordsByUid = new Map(unitRecords.map((entry) => [entry.uid, entry]));
        const startedAt = earlierIso(unit.updated_at, issuedAt);
        const project = unit.project_id
          ? (store.db
              .prepare('select repo, branch from projects where id = ?')
              .get(unit.project_id) as { repo: string; branch: string } | undefined)
          : undefined;

        const issues: Issue[] = [];
        const drafts: ClaimDraft[] = [];

        if ('claims' in result) {
          (result.claims as ClaimInput[]).forEach((claim, claimIndex) => {
            const citations: ClaimDraft['citations'] = [];
            claim.evidence.forEach((evidence, evidenceIndex) => {
              const path = `/result/claims/${claimIndex}/evidence/${evidenceIndex}`;
              const entry = recordsByUid.get(evidence.record_uid);
              if (!entry) {
                issues.push({
                  code: 'evidence.record_not_in_unit',
                  message: `record ${evidence.record_uid} is not part of the unit`,
                  path,
                });
                return;
              }
              if (!entry.record.text.includes(evidence.excerpt)) {
                issues.push({
                  code: 'evidence.excerpt_not_literal',
                  message: 'excerpt must be a literal substring of the record text',
                  path: `${path}/excerpt`,
                });
                return;
              }
              citations.push({ entry, excerpt: evidence.excerpt });
            });
            drafts.push({
              statement: claim.statement,
              className: claim.class as AgentIntakeClaimClass,
              verdict: claim.verdict,
              findings: (claim.findings ?? []).map((finding) => ({
                ref: finding.ref,
                note: finding.note,
                ...(finding.symbol ? { symbol: finding.symbol } : {}),
              })),
              missing: claim.missing ?? [],
              citations,
            });
          });
        }

        if (issues.length > 0) return fail(issues);

        const actor = { type: identity.type, id: identity.id };
        const params = {
          actor,
          unitId: unit.id,
          unitRecords,
          startedAt,
          issuedAt,
        };

        interface PendingReceipt {
          receipt: AgentIntakeReceipt;
          draft: ClaimDraft | null;
          plan: DedupePlan | null;
        }

        const pending: PendingReceipt[] = [];
        if ('claims' in result) {
          const plannedInSubmission = new Map<string, { candidateId: string; receiptId: string }>();
          for (const draft of drafts) {
            const sourceKeys = draft.citations.map((citation) =>
              sourceKey(citation.entry.record.source),
            );
            let plan = resolveDedupe(store, unit.project_id, draft.statement, sourceKeys);
            const earlier = plannedInSubmission.get(plan.dedupeKey);
            if (earlier && (plan.mode === 'new' || plan.mode === 'reopen')) {
              plan = {
                ...plan,
                mode: 'duplicate',
                candidateId: earlier.candidateId,
                referenceReceiptId: earlier.receiptId,
                referenceContentHash: null,
                insertCandidate: false,
              };
            }
            const receiptId = `rcpt-${randomUUID()}`;
            if (plan.mode === 'new' || plan.mode === 'reopen') {
              plannedInSubmission.set(plan.dedupeKey, { candidateId: plan.candidateId, receiptId });
            }
            const refChecks = draft.findings.map((finding) =>
              checkFindingRef(project?.repo ?? null, project?.branch ?? null, finding.ref),
            );
            const link = plan.referenceReceiptId
              ? {
                  receiptId: plan.referenceReceiptId,
                  ...(plan.referenceContentHash ? { contentHash: plan.referenceContentHash } : {}),
                }
              : null;
            const receipt = composeClaimReceipt({
              ...params,
              receiptId,
              draft,
              refChecks,
              ...(plan.mode === 'duplicate' && link ? { duplicateOf: link } : {}),
              ...(plan.mode === 'reopen' && link ? { resurfacedFrom: link } : {}),
            });
            pending.push({ receipt, draft, plan });
          }
        } else {
          pending.push({
            receipt: composeNoiseReceipt({
              ...params,
              draft: {
                statement: result.statement,
                className: result.class as AgentIntakeClaimClass,
                summary: result.summary,
              },
            }),
            draft: null,
            plan: null,
          });
        }

        const contractIssues = pending.flatMap((item) => validationIssues(item.receipt));
        if (contractIssues.length > 0) return fail(contractIssues);

        const signedPending: PendingReceipt[] = [];
        for (const item of pending) {
          const signed = await signAirReceipt(item.receipt, signer, issuedAt);
          const signedIssues = validationIssues(signed);
          if (signedIssues.length > 0) return fail(signedIssues);
          signedPending.push({ ...item, receipt: signed });
        }

        const summaries: UnitSubmitReceiptSummary[] = signedPending.map(({ receipt }) => ({
          receipt_id: receipt.receipt_id,
          claim_level: receipt.outcome.claim_level ?? null,
          content_hash: receipt.integrity?.content_hash.value ?? '',
        }));

        store.db.exec('begin');
        try {
          const insertReceipt = store.db.prepare(
            'insert into receipts (receipt_id, unit_id, parent_receipt_id, candidate_id, dedupe_key, project_id, claim_level, content_hash, receipt_json, created_at) values (?, ?, null, ?, ?, ?, ?, ?, ?, ?)',
          );
          for (const { receipt, draft, plan } of signedPending) {
            insertReceipt.run(
              receipt.receipt_id,
              unit.id,
              plan?.candidateId ?? null,
              plan?.dedupeKey ?? null,
              unit.project_id,
              receipt.outcome.claim_level ?? null,
              receipt.integrity?.content_hash.value ?? null,
              JSON.stringify(receipt),
              issuedAt,
            );
            if (plan && draft) {
              if (plan.insertCandidate) {
                insertCandidate(store, {
                  id: plan.candidateId,
                  projectId: unit.project_id,
                  dedupeKey: plan.dedupeKey,
                  receiptId: receipt.receipt_id,
                  statement: draft.statement,
                  claimClass: draft.className,
                  createdAt: issuedAt,
                });
              }
              recordCandidateEvidence(store, plan.candidateId, plan.evidenceKeys, issuedAt);
            }
          }
          const done = store.db
            .prepare(
              "update units set status = 'done', lease_token = null, leased_by = null, lease_expires_at = null, updated_at = ? where id = ? and lease_token = ?",
            )
            .run(issuedAt, unit.id, leaseToken);
          if (Number(done.changes) !== 1) {
            store.db.exec('rollback');
            return fail({
              code: 'lease.invalid',
              message: 'lease token does not match a leased unit',
            });
          }
          store.db.exec('commit');
        } catch (error) {
          store.db.exec('rollback');
          throw error;
        }

        logEvent('info', 'unit.submitted', {
          unit_id: unit.id,
          receipts: summaries.length,
          actor: identity.id,
        });

        return ok({ receipts: summaries });
      }),
    );
  };
}
