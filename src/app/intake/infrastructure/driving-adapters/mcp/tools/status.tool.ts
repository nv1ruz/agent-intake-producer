/** Tool `status`: contadores operativos del productor. El schema es la única fuente de verdad y se expone al cliente MCP. */
import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { runTool, toEnvelope } from '../tool-envelope.js';

export const StatusInputSchema = z
  .strictObject({})
  .describe('No parameters: status takes an empty object.');

export const STATUS_DESCRIPTION = `Operational counters: pending/leased/done units, receipts, open candidates and last ingest time. ${ENVELOPE_NOTE}`;

export function createStatusTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: STATUS_DESCRIPTION,
    inputShape: StatusInputSchema.shape,
    invoke: (identity) =>
      runTool(identity, 'status', async () => {
        const response = await useCases.getStatus.execute({ identity });
        return toEnvelope(response);
      }),
  };
}
