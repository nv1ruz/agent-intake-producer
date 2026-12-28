import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import type { ILogger } from '../../../../domain/services/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import { IdSchema } from './shared-schemas.js';

export const UnitTakeInputSchema = z.strictObject({
  project: IdSchema.optional().describe('Only take a unit belonging to this project id.'),
  lease_seconds: z
    .number()
    .int()
    .min(1)
    .max(86400)
    .optional()
    .describe('Lease duration in seconds (1..86400); default 900.'),
});

export const UNIT_TAKE_DESCRIPTION = `Lease the oldest pending unit (optionally for one project) and return its records and registered project. ${ENVELOPE_NOTE}`;

export function createUnitTakeTool(useCases: IIntakeUseCases, logger: ILogger): IToolDefinition {
  return {
    description: UNIT_TAKE_DESCRIPTION,
    inputShape: UnitTakeInputSchema.shape,
    invoke: (identity, input) =>
      runTool(
        identity,
        'unit_take',
        async () => {
          const parsed = UnitTakeInputSchema.safeParse(input ?? {});
          if (!parsed.success) return fail(inputIssues(parsed.error));
          const response = await useCases.takeUnit.execute({ identity, ...parsed.data });
          return toEnvelope(response);
        },
        logger,
      ),
  };
}
