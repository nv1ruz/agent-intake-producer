import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import { IdSchema } from './shared-schemas.js';

export const UnitTakeInputSchema = z.strictObject({
  project: IdSchema.optional(),
  lease_seconds: z.number().int().min(1).max(86400).optional(),
});

export function createUnitTakeTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: `Lease the oldest pending unit (optionally for one project) and return its records and registered project. ${ENVELOPE_NOTE}`,
    inputShape: UnitTakeInputSchema.shape,
    invoke: (identity, input) =>
      runTool(identity, 'unit_take', async () => {
        const parsed = UnitTakeInputSchema.safeParse(input ?? {});
        if (!parsed.success) return fail(inputIssues(parsed.error));
        const response = await useCases.takeUnit.execute({ identity, ...parsed.data });
        return toEnvelope(response);
      }),
  };
}
