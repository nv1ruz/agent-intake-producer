/** Tool `receipt_get`: devuelve un recibo guardado para `air-verify`. El schema es la única fuente de verdad y se expone al cliente MCP. */
import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import { IdSchema } from './shared-schemas.js';

export const ReceiptGetInputSchema = z.strictObject({
  receipt_id: IdSchema.describe('receipt_id of the stored AIR receipt to fetch.'),
});

export const RECEIPT_GET_DESCRIPTION = `Return a stored AIR receipt verbatim, ready for offline air-verify. ${ENVELOPE_NOTE}`;

export function createReceiptGetTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: RECEIPT_GET_DESCRIPTION,
    inputShape: ReceiptGetInputSchema.shape,
    invoke: (identity, input) =>
      runTool(identity, 'receipt_get', async () => {
        const parsed = ReceiptGetInputSchema.safeParse(input);
        if (!parsed.success) return fail(inputIssues(parsed.error));
        const response = await useCases.getReceipt.execute({
          identity,
          receipt_id: parsed.data.receipt_id,
        });
        return toEnvelope(response);
      }),
  };
}
