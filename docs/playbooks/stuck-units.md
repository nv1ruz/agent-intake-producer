# Units stuck or never leased

> Severity: media · Target time: 10 min

## Trigger

Any of these, confirmed in under a minute:

- `status` (`reader` token) keeps showing `units_pending > 0` while workers
  report `unit: null` from `unit_take`.
- A worker keeps getting `{ "code": "lease.expired" }` from `unit_submit`.
- `status` shows `units_leased` that does not go down across several minutes.

## Impact

Units remain unprocessed: no receipts and no candidates for those conversations.
Nothing is lost: the records stay in the store.

## Quick decision

| If                                                          | Then                                                                                                    |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `units_pending > 0` and `units_leased = 0`, workers idle    | check that workers call `unit_take` with a `worker` token and, if they filter, with the right `project` |
| `units_leased > 0` and leases look stale                    | wait for the TTL (default 900 s) — the next `unit_take` returns the unit to pending automatically       |
| `units_pending > 0` but all units belong to another project | take without `project` filter or with the matching one                                                  |
| `units_done` does not grow after successful submits         | inspect the worker logs for `workflow failed` and the server log for `use_case.failed`                  |

## Steps

### 1. Check counters

```bash
curl -s -X POST https://producer.example.com/mcp \
  -H "Authorization: Bearer $READER_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"status","arguments":{}}}'
```

Expected `result.content[0].text` contains `units_pending`, `units_leased`,
`units_done`, `last_ingest_at`.

### 2. Inspect the store (read-only)

```bash
sudo -iu producer node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("/srv/producer/store/producer.sqlite", { readOnly: true });
for (const row of db.prepare("select status, count(*) as n from units group by status").all()) console.log(row);
for (const row of db.prepare("select id, status, leased_by, lease_expires_at from units where status = '\''leased'\'' limit 10").all()) console.log(row);
db.close();'
```

Expected: no `leased` row with `lease_expires_at` clearly in the past after the
next take; if rows exist, note `leased_by`.

### 3. Expire stale leases immediately (only if waiting is unacceptable)

```bash
sudo -iu producer node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("/srv/producer/store/producer.sqlite");
const now = new Date().toISOString();
const r = db.prepare("update units set status = '\''pending'\'', lease_token = null, leased_by = null, lease_expires_at = null, updated_at = ? where status = '\''leased'\'' and lease_expires_at <= ?").run(now, now);
console.log("released", r.changes);
db.close();'
```

If leases are still valid, stop the misbehaving worker first (its lease token
remains valid until the TTL regardless of the worker being alive).

## Verification

`status` shows `units_leased` returning to 0 and `units_done` increasing after a
worker completes a unit; `unit_take` returns a unit again.

## Rollback

No rollback needed: releasing a stale lease only returns units to the pool.
Units are never deleted.

## Register

Note the lease owner (`leased_by`), how long the units were stalled, and whether
a worker crashed or only mistook the lease TTL. If a worker crashed, fix or
remove that worker.

## What not to do

- Do not delete rows from `units` or `unit_records`: the records and receipts
  reference them and the events would be lost.
- Do not edit `receipts` or `candidates` by hand: receipts are append-only and
  state is rebuilt from those tables.
- Do not use a `human` token to force a decision on an undecided candidate to
  "unblock" the queue: decide it from `candidate_list`.
