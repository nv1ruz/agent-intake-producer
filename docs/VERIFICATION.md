# Verification

What guarantees hold and the executable cases that prove them. Every case below
is a test in `test/`; the design contract is [DESIGN.md](DESIGN.md).

## Commands

```bash
npm run typecheck && npm run lint && npm run build && npm test
```

Layer boundary check (must print nothing):

```bash
grep -rn "zod\|node:sqlite\|modelcontextprotocol\|node:http" \
  src/app/intake/domain src/app/intake/application
```

Generated schema drift check is part of `npm test` (`test/docs.spec.ts`): it
regenerates the tool schemas and compares them with `docs/tools.schema.json`.

## Cases

### Ingest feed

- **Given** the contract fixture feed (`discord`, 2 records), **when**
  `feed_ingest` runs, **then** the stored batch validates with
  `validateAirFeedDocument`, `verifyAirFeedCommitment` is true and the root
  equals the fixture Merkle root (`test/feed_ingest.spec.ts`).
- **Given** a feed already ingested, **when** the same call repeats, **then**
  `accepted: 0`, `duplicated: 2`, `batch_id: null` and no new rows are stored.
- **Given** a record without `text`, **when** `feed_ingest` runs, **then** the
  result is `INVALID` with an issue under `/records/0` and nothing is written.
- **Given** an identity with role `worker`, **when** `feed_ingest` runs,
  **then** the result is `INVALID` with `auth.forbidden`.

### Unit segmentation and lease

- **Given** records linked by `reply_to`, **when** they are ingested, **then**
  they form one unit in time order.
- **Given** unlinked records in one container, **when** the gap is ≤ 60 min they
  share a unit, **when** it exceeds 60 min they split; different containers
  always split (`test/units.spec.ts`).
- **Given** two concurrent `unit_take` calls and two pending units, **then**
  each call receives a different unit.
- **Given** a lease whose `lease_expires_at` is in the past, **when**
  `unit_take` runs, **then** the unit is returned with a new token.
- **Given** `project: "other"`, **then** `unit_take` only returns units of that
  project.

### Submission, receipts and claim levels

- **Given** an excerpt that is not a literal substring, **when**
  `unit_submit` runs, **then** `INVALID` with `evidence.excerpt_not_literal`
  and the unit stays leased (`test/unit_submit.spec.ts`).
- **Given** a cited record outside the unit, **then**
  `evidence.record_not_in_unit`; **given** an unknown lease, **then**
  `lease.invalid`.
- **Given** a claim with a literal excerpt, **when** `unit_submit` runs,
  **then** the stored receipt validates, `actor` equals the submitting
  identity, `claim_level` is `cited`, `lineage.feed_commitments` carries the
  batch feed id/root, and `air-verify --strict` exits 0.
- **Given** two claims in one submission, **then** two receipts are emitted.

### Ref verification

- **Given** a finding whose `ref` exists at the cited commit and two
  independent cited sources, **when** `unit_submit` runs, **then**
  `claim_level` is `grounded`, `verification.status` is `passed`, the check
  verifier is `service:ref-checker` with `system_of_record`, and `air-verify
  --strict` exits 0 (`test/ref_verification.spec.ts`).
- **Given** a finding without `version`, **then** the branch head is checked and
  the resolved sha is recorded in the `code_reference` evidence.
- **Given** a missing file at the cited commit, **then** the claim is not
  `grounded` and `verification.status` is `failed`; the receipt still verifies
  (`air-verify` exit 0).
- **Given** no configured repo, **then** no check is emitted and the claim stays
  `cited`.
- **Given** a receipt whose verifier equals the actor, **then** the highest
  supported level is below `grounded` (self-check never grounds).
- **Given** a version that is not a commit sha (`--help`), **then** the check
  fails explicitly and no git option is parsed.

### Candidate lifecycle and dedupe

- **Given** a grounded candidate, **when** a human accepts it, **then** a new
  signed receipt is stored with `outcome.claim_level: "accepted"`,
  `acceptance.actor.id` human, `parent_receipt_refs` and `supersedes` pointing
  to the original, and the original bytes are unchanged (`test/candidates.spec.ts`).
- **Given** a rejection, **then** the level is not raised; **given** a `cited`
  candidate accepted, **then** its level stays `cited`.
- **Given** an agent token or a `human` role without human type, **then**
  `auth.forbidden`; **given** a noise receipt, **then** `candidate.not_candidate`;
  **given** a decided candidate, **then** `candidate.already_decided`.
- **Given** a second mention of an open candidate with the same statement,
  **then** a `duplicate` receipt links `duplicate_of` and `candidate_list`
  reports `mentions: 2` with aggregated evidence (`test/dedupe.spec.ts`).
- **Given** a dismissed candidate and a mention without unseen evidence,
  **then** it stays dismissed (`duplicate_of` the dismissed receipt); **given** a
  mention citing an unseen source, **then** a new open candidate is created with
  `lineage.references[].relationship: "resurfaced"`.
- **Given** an accepted candidate, **then** further mentions stay duplicates.
- **Given** the same statement in two projects, **then** two independent
  candidates exist.

### Concurrency and robustness

- **Given** two claims with the same statement in one submission, **then** one
  candidate row exists and the second receipt is `duplicate_of` the first
  (`test/robustness.spec.ts`).
- **Given** two concurrent submissions with the same statement, **then** one
  open candidate exists.
- **Given** two concurrent human decisions on one candidate, **then** exactly
  one succeeds and the other gets `candidate.already_decided`.

### Store and contract smoke

- **Given** a fresh sqlite file, **then** journal mode is `wal` and all tables
  exist; **when** reopened data survives (`test/store.spec.ts`).
- **Given** an update or delete on `receipts`, **then** sqlite aborts with
  `append-only`.
- **Given** the AIR fixture receipt, **when** hashed and signed with Ed25519,
  **then** `air-verify --strict` exits 0 (`test/smoke.spec.ts`).

### MCP server end to end

- **Given** no bearer token, **when** POST `/mcp`, **then** HTTP 401
  (`test/mcp_e2e.spec.ts`).
- **Given** each role token, **then** `tools/list` returns only that role's tools
  and calling a hidden tool answers "Tool not found".
- **Given** the ingest/worker/human/reader tokens, **when** the full loop runs
  over real MCP clients, **then** the candidate becomes `accepted`, every stored
  receipt passes `air-verify --strict`, and `status` reports the flow counters.
- **Given** the exposed tool schemas, **then** they describe nested fields and
  carry field descriptions.

### Security hygiene

- **Given** a key loaded from `AIR_SIGNING_KEY_FILE`, **when** the full flow
  runs and a log event tries to include the PEM, **then** the key appears in no
  log line, tool response or store byte; the log shows `[REDACTED]`
  (`test/hygiene.spec.ts`).
- **Given** missing `AIR_KEY_ID` or key material, **then** loading fails fast.
- **Given** `.gitignore`, **then** `.env`, `store/`, `node_modules/`, `*.pem` and
  `*.key` are ignored.
- **Given** `keygen` on an existing key file without `--force`, **then** it
  refuses to overwrite (`test/keygen.spec.ts`, `test/robustness.spec.ts`).

### Docs and schemas

- **Given** the tool registry, **when** `describeToolSchemas()` runs, **then** it
  matches `docs/tools.schema.json`; **given** the markdown docs, **then** every
  relative link resolves and every tool name is documented (`test/docs.spec.ts`).

## Non-executable

| Criterion                                                   | How to review                                       | Who      |
| ----------------------------------------------------------- | --------------------------------------------------- | -------- |
| A receipt's claim is understandable to the morning reviewer | read `candidate_list` output for a real day of feed | operator |
| The ref check matches what the worker investigated          | compare `evidence[].ref` with the cited commit      | reviewer |
| TLS and firewall on the VPS                                 | run the go-live checklist in [DEPLOY.md](DEPLOY.md) | operator |

## Thresholds

| Metric                                                 | Threshold    | Where measured                   |
| ------------------------------------------------------ | ------------ | -------------------------------- |
| `air-verify --strict` on emitted receipts              | exit 0       | tests and `receipt_get` consumer |
| Layer leak (zod/sqlite/http/MCP in domain/application) | zero matches | grep command above               |
| Generated tool schema drift                            | zero diff    | `test/docs.spec.ts`              |
| `typescript --noEmit`, `biome check`, `tsdown`         | exit 0       | commands above                   |
