import type { IIntakeUseCases } from '../../../../application/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { runTool, toEnvelope } from '../tool-envelope.js';

export function createStatusTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: `Operational counters: pending/leased/done units, receipts, open candidates and last ingest time. ${ENVELOPE_NOTE}`,
    inputShape: {},
    invoke: (identity) =>
      runTool(identity, 'status', async () => {
        const response = await useCases.getStatus.execute({ identity });
        return toEnvelope(response);
      }),
  };
}
