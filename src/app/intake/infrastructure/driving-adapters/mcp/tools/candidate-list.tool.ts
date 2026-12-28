import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import type { ILogger } from '../../../../domain/services/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import { CLAIM_CLASSES, IdSchema } from './shared-schemas.js';

export const CandidateListInputSchema = z.strictObject({
  project: IdSchema.optional().describe('Only list candidates of this project id.'),
  class: z.enum(CLAIM_CLASSES).optional().describe('Only list candidates of this claim class.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe('Maximum number of candidates to return (1..200); default 50.'),
});

export const CANDIDATE_LIST_DESCRIPTION = `List open candidates (morning view) with title, class, project, claim level, mentions and evidence. ${ENVELOPE_NOTE}`;

export function createCandidateListTool(
  useCases: IIntakeUseCases,
  logger: ILogger,
): IToolDefinition {
  return {
    description: CANDIDATE_LIST_DESCRIPTION,
    inputShape: CandidateListInputSchema.shape,
    invoke: (identity, input) =>
      runTool(
        identity,
        'candidate_list',
        async () => {
          const parsed = CandidateListInputSchema.safeParse(input ?? {});
          if (!parsed.success) return fail(inputIssues(parsed.error));
          const response = await useCases.listCandidates.execute({ identity, ...parsed.data });
          return toEnvelope(response);
        },
        logger,
      ),
  };
}
