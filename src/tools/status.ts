import { z } from 'zod';
import type { Identity } from '../auth.js';
import type { Store } from '../store/db.js';
import { type Envelope, ok, runTool } from './envelope.js';

const InputSchema = z.looseObject({});

export interface StatusResult {
  units_pending: number;
  units_leased: number;
  units_done: number;
  receipts: number;
  open_candidates: number;
  last_ingest_at: string | null;
}

function scalar(store: Store, sql: string): number {
  const row = store.db.prepare(sql).get() as { n: number } | undefined;
  return row?.n ?? 0;
}

export async function statusTool(
  store: Store,
  identity: Identity,
  rawInput: unknown,
): Promise<Envelope<StatusResult>> {
  return runTool(identity, 'status', async () => {
    InputSchema.safeParse(rawInput ?? {});
    const last = store.db.prepare('select max(created_at) as at from batches').get() as {
      at: string | null;
    };
    return ok({
      units_pending: scalar(store, "select count(*) as n from units where status = 'pending'"),
      units_leased: scalar(store, "select count(*) as n from units where status = 'leased'"),
      units_done: scalar(store, "select count(*) as n from units where status = 'done'"),
      receipts: scalar(store, 'select count(*) as n from receipts'),
      open_candidates: scalar(store, "select count(*) as n from candidates where status = 'open'"),
      last_ingest_at: last.at,
    });
  });
}
