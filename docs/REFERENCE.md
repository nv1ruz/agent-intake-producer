# Reference: producer MCP surface

What each tool accepts and returns, the error codes, the CLI and the runtime
environment. For a guided connection see [Integration](INTEGRATION.md).

Manual document. It is updated with any change to a tool schema, issue code,
CLI command or environment variable; the full machine-readable JSON Schema of
every tool input is [tools.schema.json](tools.schema.json), generated with
`npm run docs:schemas` (a test fails if it drifts).

Contract consumed: `@nv1ruz/agent-intake-receipt@1.1.0` (AIR `agent-intake-receipt/v1.0`
and `air-feed/v1`). Receipt and feed fields belong to that contract:
<https://github.com/nv1ruz/agent-intake-receipt>.

## Index

- [Envelope](#envelope)
- [feed_ingest](#feed_ingest) · [unit_take](#unit_take) · [unit_submit](#unit_submit)
- [candidate_list](#candidate_list) · [candidate_decide](#candidate_decide)
- [receipt_get](#receipt_get) · [status](#status)
- [Issue codes](#issue-codes)
- [Environment variables](#environment-variables)
- [CLI](#cli)

## Envelope

Every tool call resolves to a JSON text content:

```json
{ "ok": true, ...fields }
{ "ok": false, "issues": [ { "code": "lease.invalid", "message": "lease token does not match a leased unit" } ] }
```

`issues[].path` is a JSON Pointer into the offending input when it applies.

Role visibility (`tools/list` per token):

| Role     | Tools                                                         |
| -------- | ------------------------------------------------------------- |
| `ingest` | `feed_ingest`                                                 |
| `worker` | `unit_take`, `unit_submit`                                    |
| `human`  | `candidate_list`, `candidate_decide`, `receipt_get`, `status` |
| `reader` | `candidate_list`, `receipt_get`, `status`                     |

## feed_ingest

Role `ingest`. Validates records against `air-feed/v1`, builds one committed
batch, stores records and groups them into units. Idempotent by
`source.system/type/id`.

| Field                                    | Type                    | Required | Default | Constraint                                               |
| ---------------------------------------- | ----------------------- | -------- | ------- | -------------------------------------------------------- |
| `source`                                 | ExternalReference       | yes      | —       | `system`, `type`, `id` non-blank, max 512                |
| `scope.project`                          | ExternalReference       | no       | —       | project id used to resolve the repo                      |
| `scope.note` / `scope.metadata`          | string / object         | no       | —       | max 20000 / any JSON                                     |
| `records`                                | AirFeedRecord[]         | yes      | —       | 1..10000                                                 |
| `records[].id`                           | string                  | yes      | —       | non-blank, max 512, unique in batch                      |
| `records[].source`                       | ExternalReference       | yes      | —       | record identity in its origin                            |
| `records[].occurred_at`                  | string                  | yes      | —       | RFC 3339 with offset or `Z`                              |
| `records[].text`                         | string                  | yes      | —       | non-blank, max 20000                                     |
| `records[].container` / `author`         | external ref / actor    | no       | —       | `author.type` in `agent,service,human,team,system,other` |
| `records[].kind`                         | string                  | no       | —       | max 512, e.g. `message`, `log_line`                      |
| `records[].links`                        | `{reply_to?, thread?}`  | no       | —       | record ids inside the batch                              |
| `records[].refs` / `digest` / `metadata` | array / digest / object | no       | —       | max 1000 refs                                            |

ExternalReference fields: `system`, `type`, `id` (required), `uri`, `version`,
`digest {algorithm, value, encoding?}`, `metadata`.

Returns `{ok, batch_id, feed_id, root, record_count, accepted, duplicated}`;
`batch_id`/`feed_id`/`root` are `null` when every record was already stored.

```json
{
  "ok": true,
  "batch_id": "uuid",
  "feed_id": "discord:soporte:uuid",
  "root": "5857e2211e2348718b82d8c602c5e113aa7a50a41254c41c3cecd79f45ae0a48",
  "record_count": 2,
  "accepted": 2,
  "duplicated": 0
}
```

## unit_take

Role `worker`. Leases the oldest pending unit (optionally filtered by project).

| Field           | Type    | Required | Default | Constraint         |
| --------------- | ------- | -------- | ------- | ------------------ |
| `project`       | string  | no       | —       | non-blank, max 512 |
| `lease_seconds` | integer | no       | 900     | 1..86400           |

Returns `{ok, lease_token, expires_at, unit}`; `unit` is `null` when nothing is
pending. `unit.records[]` carries `uid` plus the original record fields.

```json
{
  "ok": true,
  "lease_token": "uuid",
  "expires_at": "2026-03-10T02:15:00.000Z",
  "unit": {
    "id": "uuid",
    "project": { "id": "nv1-ai", "repo": "/srv/repos/nv1-ai", "branch": "main" },
    "records": [{ "uid": "uuid", "id": "m1", "text": "..." }]
  }
}
```

## unit_submit

Role `worker`. The agent submits a proposal; the producer checks refs, composes
and signs one receipt per claim (or one noise receipt).

| Field                               | Type          | Required | Default | Constraint                                                          |
| ----------------------------------- | ------------- | -------- | ------- | ------------------------------------------------------------------- |
| `lease_token`                       | string        | yes      | —       | token returned by `unit_take`                                       |
| `result.disposition`                | `"noise"`     | one of   | —       | marks noise proposals                                               |
| `result.summary`                    | string        | noise    | —       | why the unit is noise                                               |
| `result.statement` / `result.class` | string / enum | noise    | —       | class in `bug,feature,question,docs_gap,incident`                   |
| `result.claims`                     | array         | one of   | —       | 1..1000                                                             |
| `claims[].statement`                | string        | yes      | —       | one sentence, max 20000                                             |
| `claims[].class`                    | enum          | yes      | —       | `bug,feature,question,docs_gap,incident`                            |
| `claims[].evidence`                 | array         | yes      | —       | 1..1000                                                             |
| `evidence[].record_uid`             | string        | yes      | —       | `uid` from the leased unit                                          |
| `evidence[].excerpt`                | string        | yes      | —       | literal substring of the record text                                |
| `claims[].verdict`                  | enum          | yes      | —       | `located,absent,unclear`                                            |
| `claims[].findings`                 | array         | yes      | —       | max 1000 (may be empty); `{ref (ExternalReference), note, symbol?}` |
| `claims[].missing`                  | string[]      | no       | `[]`    | max 1000                                                            |

Returns `{ok, receipts:[{receipt_id, claim_level, content_hash}]}`. `claim_level`
is the strongest level the receipt fields support; a `duplicate` receipt has
`claim_level: null`.

```json
{
  "ok": true,
  "receipts": [{ "receipt_id": "rcpt-uuid", "claim_level": "grounded", "content_hash": "hex" }]
}
```

## candidate_list

Roles `human`, `reader`. Open candidates of the morning view.

| Field     | Type    | Required | Default | Constraint            |
| --------- | ------- | -------- | ------- | --------------------- |
| `project` | string  | no       | —       | filter by project id  |
| `class`   | enum    | no       | —       | filter by claim class |
| `limit`   | integer | no       | 50      | 1..200                |

Returns `{ok, candidates:[{receipt_id, title, summary, class, project,
claim_level, mentions, created_at, evidence[]}]}`. `evidence[]` is aggregated and
deduplicated across the candidate and its duplicate mentions.

## candidate_decide

Role `human` (and identity type `human`). Accepts or rejects an open candidate.

| Field        | Type   | Required | Default | Constraint                             |
| ------------ | ------ | -------- | ------- | -------------------------------------- |
| `receipt_id` | string | yes      | —       | receipt id of the open candidate       |
| `decision`   | enum   | yes      | —       | `accepted` or `rejected`               |
| `notes`      | string | no       | —       | recorded in `outcome.acceptance.notes` |

Returns `{ok, receipt}`: the new signed receipt that supersedes the original
(`parent_receipt_refs` + `references[relationship=supersedes]`). The original
receipt is not modified.

## receipt_get

Roles `human`, `reader`.

| Field        | Type   | Required | Default | Constraint        |
| ------------ | ------ | -------- | ------- | ----------------- |
| `receipt_id` | string | yes      | —       | stored receipt id |

Returns `{ok, receipt}`: the stored AIR receipt verbatim, ready for
`air-verify --strict`.

## status

Roles `human`, `reader`. No parameters (`{}`).

Returns `{ok, units_pending, units_leased, units_done, receipts,
open_candidates, last_ingest_at}`.

```json
{
  "ok": true,
  "units_pending": 2,
  "units_leased": 1,
  "units_done": 14,
  "receipts": 18,
  "open_candidates": 3,
  "last_ingest_at": "2026-03-10T01:00:00.000Z"
}
```

## Issue codes

Producer-defined codes:

| Code                           | Cause                                                            | What to do                               |
| ------------------------------ | ---------------------------------------------------------------- | ---------------------------------------- |
| `input.invalid`                | zod rejected the tool input (missing/extra field, bound, format) | fix arguments using `tools.schema.json`  |
| `auth.forbidden`               | identity role (or type) cannot call the tool                     | use a token with the right role          |
| `lease.invalid`                | lease token matches no leased unit                               | take a unit again                        |
| `lease.expired`                | lease TTL elapsed                                                | take again; the unit returned to pending |
| `evidence.record_not_in_unit`  | cited `record_uid` is not part of the unit                       | use a `uid` from `unit_take`             |
| `evidence.excerpt_not_literal` | excerpt is not a literal substring of the record text            | copy the exact record text               |
| `feed.occurred_at`             | `occurred_at` is not a parseable timestamp                       | send RFC 3339                            |
| `feed.commitment_mismatch`     | recomputed Merkle root differs from the document                 | report a bug; no state was written       |
| `candidate.not_found`          | receipt id does not exist                                        | check `candidate_list`                   |
| `candidate.not_candidate`      | receipt is not a candidate (`noise`, `duplicate`)                | only candidates can be decided           |
| `candidate.already_decided`    | candidate already has a decision or is not open                  | nothing to decide                        |
| `receipt.not_found`            | receipt id does not exist                                        | check the id                             |
| `internal`                     | unexpected failure; details are in the server log                | retry; inspect logs if it persists       |

Contract validator codes pass through unchanged, with their JSON Pointer in
`path`: `schema.required`, `schema.additional_properties`, `schema.property_names`,
`schema.<keyword>`, `semantic.record_count_mismatch`, `semantic.duplicate_record_id`,
`semantic.duplicate_id`, `semantic.duplicate_feed_id`, `semantic.unresolved_evidence_ref`,
`semantic.timestamp_order`, `semantic.candidate_support`, `semantic.duplicate_support`,
`semantic.insufficient_support`, `semantic.claim_level_unsupported`,
`semantic.self_verification`, `semantic.self_acceptance`.

## Environment variables

| Variable                 | Required       | Default                 | Meaning                                              |
| ------------------------ | -------------- | ----------------------- | ---------------------------------------------------- |
| `AIR_KEY_ID`             | yes (server)   | —                       | key id advertised in every signature                 |
| `AIR_SIGNING_KEY_FILE`   | one of the two | —                       | path to PKCS8 PEM Ed25519 private key                |
| `AIR_SIGNING_KEY`        | one of the two | —                       | inline PEM (alternative to file)                     |
| `AIR_SIGNER_ID`          | no             | `intake-producer@0.1`   | signer identity in the signature                     |
| `PRODUCER_STORE`         | no             | `store/producer.sqlite` | sqlite store path                                    |
| `HOST` / `PORT`          | no             | `127.0.0.1` / `8787`    | listen address of the MCP server                     |
| `PRODUCER_PROJECTS_FILE` | no             | —                       | JSON file with repositories investigators may verify |

## CLI

```bash
npm run token -- issue --id <id> --type <agent|human> --role <ingest|worker|human|reader> [--label <label>]
npm run token -- revoke <token>
npm run token -- whoami <token>
npm run keygen -- --out store/signing.pem --key-id producer-1 [--force]
npm run docs:schemas
npm run docs:dbml
```

- `token issue` prints the raw token once; only its SHA-256 hash is stored. The
  `human` role requires `--type human`; `--type service` is rejected (internal).
- `token whoami` prints the identity JSON or `null` (exit 1).
- `keygen` writes the private key with mode 0600 and prints
  `{key_id, key_file, public_key}`; it refuses to overwrite without `--force`.
- `docs:schemas` regenerates `docs/tools.schema.json` from the zod schemas.
- `docs:dbml` regenerates `docs/database-schema.dbml` from the sqlite schema.
- `npm run start` and `npm run token` load `.env` from the working directory when
  present (`node --env-file-if-exists=.env`); the built files can also be run
  directly with the environment already exported.

## Versioning

- Producer version is `package.json` `version` (`0.1.0`). Tool names, input
  schemas and issue codes are the public surface; breaking changes bump the
  minor/major.
- AIR receipts and feed documents follow the contract package versions; the
  consumer verifies with `air-verify` from that package.
