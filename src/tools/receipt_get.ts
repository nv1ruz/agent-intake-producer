import type { AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import { z } from 'zod';
import type { Identity } from '../auth.js';
import type { Store } from '../store/db.js';
import { type Envelope, fail, ok, runTool } from './envelope.js';

const InputSchema = z.looseObject({
  receipt_id: z.string().min(1),
});

export type ReceiptGetInput = z.infer<typeof InputSchema>;

export interface ReceiptGetResult {
  receipt: AgentIntakeReceipt;
}

export async function receiptGet(
  store: Store,
  identity: Identity,
  rawInput: unknown,
): Promise<Envelope<ReceiptGetResult>> {
  return runTool(identity, 'receipt_get', async () => {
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

    const row = store.db
      .prepare('select receipt_json from receipts where receipt_id = ?')
      .get(parsed.data.receipt_id) as { receipt_json: string } | undefined;
    if (!row) {
      return fail({
        code: 'receipt.not_found',
        message: `receipt ${parsed.data.receipt_id} was not found`,
      });
    }

    return ok({ receipt: JSON.parse(row.receipt_json) as AgentIntakeReceipt });
  });
}
