import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';

const CandidateDecideInputSchema = z.looseObject({
  receipt_id: z.string().min(1),
  decision: z.enum(['accepted', 'rejected']),
  notes: z.string().min(1).optional(),
});

export function createCandidateDecideTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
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
  };
}
