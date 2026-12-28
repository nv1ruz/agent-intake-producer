import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Identity } from '../auth.js';
import { logEvent } from '../log.js';
import type { Store } from '../store/db.js';
import { type Envelope, fail, ok, runTool } from './envelope.js';

const DEFAULT_LEASE_SECONDS = 900;

const InputSchema = z.looseObject({
  project: z.string().min(1).optional(),
  lease_seconds: z.number().int().min(1).max(86400).optional(),
});

export type UnitTakeInput = z.infer<typeof InputSchema>;

export interface UnitTakeResult {
  lease_token: string | null;
  expires_at: string | null;
  unit: {
    id: string;
    project: { id: string; repo: string; branch: string } | null;
    records: Array<{ uid: string } & Record<string, unknown>>;
  } | null;
}

export async function unitTake(
  store: Store,
  identity: Identity,
  rawInput: unknown,
): Promise<Envelope<UnitTakeResult>> {
  return runTool(identity, 'unit_take', async () => {
    const parsed = InputSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return fail(
        parsed.error.issues.map((issue) => ({
          code: 'input.invalid',
          message: issue.message,
          path: `/${issue.path.map(String).join('/')}`,
        })),
      );
    }

    const leaseSeconds = parsed.data.lease_seconds ?? DEFAULT_LEASE_SECONDS;
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + leaseSeconds * 1000).toISOString();

    store.db
      .prepare(
        "update units set status = 'pending', lease_token = null, leased_by = null, lease_expires_at = null, updated_at = ? where status = 'leased' and lease_expires_at is not null and lease_expires_at <= ?",
      )
      .run(nowIso, nowIso);

    const project = parsed.data.project;
    const nextUnit = project
      ? store.db.prepare(
          "select id from units where status = 'pending' and project_id = ? order by created_at, id limit 1",
        )
      : store.db.prepare(
          "select id from units where status = 'pending' order by created_at, id limit 1",
        );
    const claim = store.db.prepare(
      "update units set status = 'leased', lease_token = ?, leased_by = ?, lease_expires_at = ?, updated_at = ? where id = ? and status = 'pending'",
    );

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const row = (project ? nextUnit.get(project) : nextUnit.get()) as { id: string } | undefined;
      if (!row) return ok({ lease_token: null, expires_at: null, unit: null });

      const leaseToken = randomUUID();
      const result = claim.run(leaseToken, identity.id, expiresAt, nowIso, row.id);
      if (Number(result.changes) !== 1) continue;

      const unitRow = store.db
        .prepare('select id, project_id from units where id = ?')
        .get(row.id) as {
        id: string;
        project_id: string | null;
      };
      const projectRow = unitRow.project_id
        ? (store.db
            .prepare('select id, repo, branch from projects where id = ?')
            .get(unitRow.project_id) as { id: string; repo: string; branch: string } | undefined)
        : undefined;

      const recordRows = store.db
        .prepare(
          'select r.uid, r.record_json from unit_records ur join records r on r.uid = ur.record_uid where ur.unit_id = ? order by r.occurred_at, r.uid',
        )
        .all(unitRow.id) as Array<{ uid: string; record_json: string }>;
      const records = recordRows.map((recordRow) => ({
        uid: recordRow.uid,
        ...(JSON.parse(recordRow.record_json) as Record<string, unknown>),
      }));

      logEvent('info', 'unit.taken', {
        unit_id: unitRow.id,
        expires_at: expiresAt,
        actor: identity.id,
      });

      return ok({
        lease_token: leaseToken,
        expires_at: expiresAt,
        unit: {
          id: unitRow.id,
          project: projectRow ?? null,
          records,
        },
      });
    }

    return ok({ lease_token: null, expires_at: null, unit: null });
  });
}
