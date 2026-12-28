import { z } from 'zod';
import type { ReceiptSigner } from '../air/signer.js';
import type { Identity } from '../auth.js';
import type { Store } from '../store/db.js';
import { candidateDecide } from './candidate_decide.js';
import { candidateList } from './candidate_list.js';
import type { ToolName } from './catalog.js';
import type { Envelope } from './envelope.js';
import { feedIngest } from './feed_ingest.js';
import { receiptGet } from './receipt_get.js';
import { statusTool } from './status.js';
import { createUnitSubmit } from './unit_submit.js';
import { unitTake } from './unit_take.js';

export interface ToolSpec {
  description: string;
  inputShape: Record<string, z.ZodType>;
  invoke: (identity: Identity, input: unknown) => Promise<Envelope<object>>;
}

const ENVELOPE_NOTE = 'Returns a JSON envelope: {ok:true, ...} or {ok:false, issues:[...]}.';

export function buildToolset(store: Store, signer: ReceiptSigner): Record<ToolName, ToolSpec> {
  const unitSubmit = createUnitSubmit(store, signer);
  return {
    feed_ingest: {
      description: `Ingest records of one channel into the feed: validates them against air-feed/v1, builds a committed batch, stores records and groups them into units. Idempotent by record source identity. ${ENVELOPE_NOTE}`,
      inputShape: {
        source: z.unknown(),
        scope: z.unknown().optional(),
        records: z.array(z.unknown()),
      },
      invoke: (identity, input) => feedIngest(store, identity, input),
    },
    unit_take: {
      description: `Lease the oldest pending unit (optionally for one project) and return its records and registered project. ${ENVELOPE_NOTE}`,
      inputShape: {
        project: z.string().optional(),
        lease_seconds: z.number().int().optional(),
      },
      invoke: (identity, input) => unitTake(store, identity, input),
    },
    unit_submit: {
      description: `Submit the proposal for a leased unit: either {disposition:'noise', summary, statement, class} or {claims:[{statement, class, evidence:[{record_uid, excerpt}], verdict, findings, missing?}]}. The server verifies refs, composes, signs and stores receipts. ${ENVELOPE_NOTE}`,
      inputShape: {
        lease_token: z.string(),
        result: z.unknown(),
      },
      invoke: unitSubmit,
    },
    candidate_list: {
      description: `List open candidates (morning view) with title, class, project, claim level, mentions and evidence. ${ENVELOPE_NOTE}`,
      inputShape: {
        project: z.string().optional(),
        class: z.enum(['bug', 'feature', 'question', 'docs_gap', 'incident']).optional(),
        limit: z.number().int().optional(),
      },
      invoke: (identity, input) => candidateList(store, identity, input),
    },
    candidate_decide: {
      description: `Record a human decision (accepted|rejected) on a candidate as a new signed receipt that supersedes it. Requires a human identity. ${ENVELOPE_NOTE}`,
      inputShape: {
        receipt_id: z.string(),
        decision: z.enum(['accepted', 'rejected']),
        notes: z.string().optional(),
      },
      invoke: (identity, input) => candidateDecide(store, signer, identity, input),
    },
    receipt_get: {
      description: `Return a stored AIR receipt verbatim, ready for offline air-verify. ${ENVELOPE_NOTE}`,
      inputShape: { receipt_id: z.string() },
      invoke: (identity, input) => receiptGet(store, identity, input),
    },
    status: {
      description: `Operational counters: pending/leased/done units, receipts, open candidates and last ingest time. ${ENVELOPE_NOTE}`,
      inputShape: {},
      invoke: (identity, input) => statusTool(store, identity, input),
    },
  };
}
