import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import type { ILogger } from '../../../../domain/services/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import { IdSchema, LongStringSchema } from './shared-schemas.js';

export const CandidateDecideInputSchema = z.strictObject({
  receipt_id: IdSchema.describe('receipt_id of the open candidate to decide on.'),
  decision: z
    .enum(['accepted', 'rejected'])
    .describe('accepted to take the candidate or rejected to dismiss it.'),
  notes: LongStringSchema.optional().describe('Optional human note recorded on the decision.'),
});

export const CANDIDATE_DECIDE_DESCRIPTION = `Record a human decision (accepted|rejected) on a candidate as a new signed receipt that supersedes it. Requires a human identity. ${ENVELOPE_NOTE}`;

export function createCandidateDecideTool(
  useCases: IIntakeUseCases,
  logger: ILogger,
): IToolDefinition {
  return {
    description: CANDIDATE_DECIDE_DESCRIPTION,
    inputShape: CandidateDecideInputSchema.shape,
    invoke: (identity, input) =>
      runTool(
        identity,
        'candidate_decide',
        async () => {
          const parsed = CandidateDecideInputSchema.safeParse(input);
          if (!parsed.success) return fail(inputIssues(parsed.error));
          const response = await useCases.decideCandidate.execute({
            identity,
            receipt_id: parsed.data.receipt_id,
            decision: parsed.data.decision,
            ...(parsed.data.notes ? { notes: parsed.data.notes } : {}),
          });
          return toEnvelope(response);
        },
        logger,
      ),
  };
}
