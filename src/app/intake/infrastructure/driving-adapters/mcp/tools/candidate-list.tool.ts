import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import { CLAIM_CLASSES } from './shared-schemas.js';

const CandidateListInputSchema = z.looseObject({
  project: z.string().min(1).optional(),
  class: z.enum(CLAIM_CLASSES).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export function createCandidateListTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: `List open candidates (morning view) with title, class, project, claim level, mentions and evidence. ${ENVELOPE_NOTE}`,
    inputShape: {
      project: z.string().optional(),
      class: z.enum(CLAIM_CLASSES).optional(),
      limit: z.number().int().optional(),
    },
    invoke: (identity, input) =>
      runTool(identity, 'candidate_list', async () => {
        const parsed = CandidateListInputSchema.safeParse(input ?? {});
        if (!parsed.success) return fail(inputIssues(parsed.error));
        const response = await useCases.listCandidates.execute({ identity, ...parsed.data });
        return toEnvelope(response);
      }),
  };
}
