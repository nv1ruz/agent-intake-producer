import { type AgentIntakeReceipt, validateAgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import { z } from 'zod';
import { composeDecisionReceipt } from '../air/compose.js';
import { signAirReceipt } from '../air/sign.js';
import type { ReceiptSigner } from '../air/signer.js';
import type { Identity } from '../auth.js';
import { setCandidateStatus } from '../candidates/state.js';
import { logEvent } from '../log.js';
import type { Store } from '../store/db.js';
import { withWriteLock } from '../store/lock.js';
import { type Envelope, fail, ok, runTool } from './envelope.js';

const InputSchema = z.looseObject({
  receipt_id: z.string().min(1),
  decision: z.enum(['accepted', 'rejected']),
  notes: z.string().min(1).optional(),
});

export type CandidateDecideInput = z.infer<typeof InputSchema>;

export interface CandidateDecideResult {
  receipt: AgentIntakeReceipt;
}

function validationIssues(receipt: AgentIntakeReceipt) {
  const result = validateAgentIntakeReceipt(receipt);
  if (result.ok) return [];
  return result.issues.map((issue) => ({
    code: issue.code,
    message: issue.message,
    path: issue.path,
  }));
}

export async function candidateDecide(
  store: Store,
  signer: ReceiptSigner,
  identity: Identity,
  rawInput: unknown,
): Promise<Envelope<CandidateDecideResult>> {
  return runTool(identity, 'candidate_decide', () =>
    withWriteLock(async () => {
      if (identity.type !== 'human') {
        return fail({
          code: 'auth.forbidden',
          message: 'only a human identity can accept or reject a candidate',
        });
      }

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
      const { receipt_id: receiptId, decision, notes } = parsed.data;

      const row = store.db
        .prepare(
          'select unit_id, candidate_id, dedupe_key, project_id, receipt_json from receipts where receipt_id = ?',
        )
        .get(receiptId) as
        | {
            unit_id: string | null;
            candidate_id: string | null;
            dedupe_key: string | null;
            project_id: string | null;
            receipt_json: string;
          }
        | undefined;
      if (!row) {
        return fail({ code: 'candidate.not_found', message: `receipt ${receiptId} was not found` });
      }
      const original = JSON.parse(row.receipt_json) as AgentIntakeReceipt;
      if (original.outcome.disposition !== 'candidate') {
        return fail({
          code: 'candidate.not_candidate',
          message: `receipt ${receiptId} is not a candidate (${original.outcome.disposition})`,
        });
      }

      const decided = store.db
        .prepare('select receipt_id from receipts where parent_receipt_id = ? limit 1')
        .get(receiptId) as { receipt_id: string } | undefined;
      if (decided) {
        return fail({
          code: 'candidate.already_decided',
          message: `candidate ${receiptId} was already decided by ${decided.receipt_id}`,
        });
      }
      const candidateRow = row.candidate_id
        ? (store.db
            .prepare('select status, receipt_id from candidates where id = ?')
            .get(row.candidate_id) as { status: string; receipt_id: string } | undefined)
        : undefined;
      const isOpen = candidateRow?.status === 'open' && candidateRow.receipt_id === receiptId;
      if (!isOpen) {
        return fail({
          code: 'candidate.already_decided',
          message: `candidate ${receiptId} is no longer open`,
        });
      }

      const occurredAt = new Date().toISOString();
      const composed = composeDecisionReceipt({
        actor: signer.signer,
        original,
        decision,
        decider: { type: 'human', id: identity.id },
        occurredAt,
        ...(notes ? { notes } : {}),
      });
      const composedIssues = validationIssues(composed);
      if (composedIssues.length > 0) return fail(composedIssues);

      const signed = await signAirReceipt(composed, signer, occurredAt);
      const signedIssues = validationIssues(signed);
      if (signedIssues.length > 0) return fail(signedIssues);

      store.db.exec('begin');
      try {
        store.db
          .prepare(
            'insert into receipts (receipt_id, unit_id, parent_receipt_id, candidate_id, dedupe_key, project_id, claim_level, content_hash, receipt_json, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(
            signed.receipt_id,
            row.unit_id,
            receiptId,
            row.candidate_id,
            row.dedupe_key,
            row.project_id,
            signed.outcome.claim_level ?? null,
            signed.integrity?.content_hash.value ?? null,
            JSON.stringify(signed),
            occurredAt,
          );
        if (row.candidate_id) {
          setCandidateStatus(
            store,
            row.candidate_id,
            decision === 'accepted' ? 'accepted' : 'dismissed',
            occurredAt,
          );
        }
        store.db.exec('commit');
      } catch (error) {
        store.db.exec('rollback');
        throw error;
      }

      logEvent('info', 'candidate.decided', {
        candidate_id: row.candidate_id,
        receipt_id: signed.receipt_id,
        decision,
        actor: identity.id,
      });

      return ok({ receipt: signed });
    }),
  );
}
