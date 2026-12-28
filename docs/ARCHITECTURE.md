# agent-intake-producer — architecture

MCP server with state that turns raw channel records into signed AIR intake
receipts; the boundary is the MCP endpoint and the AIR contract files.

## Context

```mermaid
flowchart LR
  CA[Channel agents] -->|feed_ingest| S[agent-intake-producer<br/>MCP server]
  WA[Worker agents] -->|unit_take / unit_submit| S
  HU[Human / morning clients] -->|candidate_list / candidate_decide / receipt_get| S
  OP[Operator CLI<br/>token / keygen] --> DB[(sqlite store)]
  S --> DB
  S -->|read-only git| REPO[(Project repos clone)]
  S -->|Ed25519 signature| KEY[(signing.pem env)]
  S -->|air-verify offline| ANY[Any consumer]
```

- **Channel agents**: send normalized source records (`feed_ingest`).
- **Worker agents**: lease one unit, investigate it on their side, submit a
  proposal (`unit_take` / `unit_submit`).
- **Human / morning clients**: list open candidates, accept or dismiss them,
  fetch a receipt for offline verification.
- **Operator CLI**: issues/revokes tokens and generates the signing key.
- **sqlite store**: single source of truth (feed, units, leases, receipts,
  candidates, tokens).
- **Projects config**: JSON file read at boot into an in-memory registry
  (id, repo, branch); not persisted in sqlite.
- **Project repos**: read-only git mirrors used by the ref checker.

## Modules

| Module                             | Path                                                 | Responsibility                                                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Common interfaces                  | `src/common/interfaces`                              | `EProcessStatus`, `IProcessResponse`, `IProcessIssue`: layer-neutral use-case result contract                                                                    |
| Domain                             | `src/app/intake/domain`                              | Entities, DTOs, repository ports, pure services (segmentation, statement normalization, candidate dedupe, receipt composition), ports for signer and ref checker |
| Application                        | `src/app/intake/application`                         | Seven use cases (one per tool), tool role policy, technical ports (logger, unit of work, write lock) and process-response helpers; orchestration only            |
| Infrastructure — repositories      | `src/app/intake/infrastructure/repositories/sqlite`  | sqlite store, DDL, repository implementations, `SqliteUnitOfWork`                                                                                                |
| Infrastructure — external services | `src/app/intake/infrastructure/external-services`    | `GitRefChecker`, `Ed25519ReceiptSigner`, `JsonLoggerService`, `TokenManagerService`                                                                              |
| Infrastructure — MCP adapter       | `src/app/intake/infrastructure/driving-adapters/mcp` | HTTP `/mcp`, bearer auth, per-role tool registration, one file per tool with its zod schema and description, schema descriptor export                            |
| Infrastructure — CLI adapter       | `src/app/intake/infrastructure/driving-adapters/cli` | `token` (issue/revoke/whoami), `keygen`, `export-schemas`                                                                                                        |
| Composition root                   | `src/app/intake/composition-root.ts`                 | Wires repositories, services, logger and use cases into `IntakeModule`                                                                                           |
| Process bootstrap                  | `src/main.ts`                                        | Reads env, opens store, loads signer and projects file, starts the HTTP server, handles signals                                                                  |
| Package entry                      | `src/index.ts`                                       | Public exports of the bounded context                                                                                                                            |

## Dependencies

```text
driving adapters (MCP, CLI) ─┐
                              ▼
process bootstrap ──────► composition-root ──────► infrastructure
                              │                         │
                              ▼                         ▼
                         application ─────────────► domain
                         (use cases)               (ports, services)
```

- `domain` imports only `@nv1ruz/agent-intake-receipt` types/claims helpers and
  standard utilities. It never imports application, infrastructure, zod, MCP,
  sqlite or HTTP.
- `application` imports domain, `common`, and the write lock. No zod, MCP,
  sqlite or HTTP.
- `infrastructure` implements domain ports and may import application/domain.
- `composition-root` is the only place that knows concrete adapters together.
- JSON Schema input validation (zod) lives only at the driving edges: the MCP
  adapter's tool input schemas and the config/CLI loaders
  (`infrastructure/config/`). Business validation lives in use cases or domain
  services.

## Main flows

### Ingest a feed batch

```mermaid
sequenceDiagram
  participant A as Channel agent
  participant M as MCP adapter
  participant U as IngestFeedUseCase
  participant R as FeedRepository
  participant S as sqlite
  A->>M: feed_ingest {source, scope, records}
  M->>M: zod parse, role ingest
  M->>U: execute(payload)
  U->>U: write lock, validate records (AIR), dedupe by source id
  U->>U: build air-feed/v1 batch, Merkle root, verify commitment
  U->>R: saveBatch(batch, records, units) inside UnitOfWork
  R->>S: insert batch, records, units, unit_records
  U-->>M: SUCCESS {batch_id, feed_id, root, ...}
  M-->>A: {ok:true, ...}
```

### Take and submit a unit

```mermaid
sequenceDiagram
  participant W as Worker agent
  participant M as MCP adapter
  participant U as SubmitUnitUseCase
  participant RC as RefChecker
  participant SG as ReceiptSigner
  W->>M: unit_take {project?}
  M->>M: role worker
  M-->>W: lease_token, expires_at, unit{records, project}
  W->>M: unit_submit {lease_token, result}
  M->>U: execute(payload)
  U->>U: check lease, literal excerpts, compose receipts
  U->>RC: git cat-file check per finding ref
  U->>SG: content hash + Ed25519 signature
  U->>U: UnitOfWork: save receipts, candidate state, complete unit
  M-->>W: {ok:true, receipts:[{receipt_id, claim_level, content_hash}]}
```

### Decide a candidate

```mermaid
sequenceDiagram
  participant H as Human client
  participant M as MCP adapter
  participant U as DecideCandidateUseCase
  participant S as sqlite
  H->>M: candidate_decide {receipt_id, decision}
  M->>U: execute(payload) (role human, type human)
  U->>S: verify candidate is open, build superseding receipt
  U->>U: sign with producer key, actor=producer, acceptance.actor=human
  U->>S: UnitOfWork: insert decision receipt, set candidate status
  M-->>H: {ok:true, receipt}
```

## Data

Relational model (columns, PK, FKs, indexes, CHECKs, triggers): [database-schema.dbml](database-schema.dbml) — generated from `store.ts` with `npm run docs:dbml`.

| What                                                        | Where                                            | Format                                                                                                                                                 | Who writes                                               |
| ----------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| Feed batches (`air-feed/v1` document, feed id, Merkle root) | sqlite table `batches`                           | JSON document + scalar columns                                                                                                                         | `FeedSqliteRepository.saveBatch` via `IngestFeedUseCase` |
| Normalized records                                          | sqlite `records`                                 | one row per record + `record_json`; unique by `(source_system, source_type, source_id)`                                                                | same transaction as the batch                            |
| Units and membership                                        | sqlite `units`, `unit_records`                   | status `pending/leased/done` + lease columns; one row per record link                                                                                  | ingest creates; `unit_take`/`unit_submit` update status  |
| Receipts                                                    | sqlite `receipts`                                | full AIR JSON + indexed columns (`parent_receipt_id`, `candidate_id`, `dedupe_key`, `project_id`, `claim_level`, `content_hash`); append-only triggers | `submit-unit` and `decide-candidate` under `UnitOfWork`  |
| Candidate state                                             | sqlite `candidates`, `candidate_evidence`        | status `open/dismissed/accepted`; one open row per `(dedupe_key, project)`; evidence source keys                                                       | `submit-unit` and `decide-candidate`                     |
| Tokens                                                      | sqlite `tokens`                                  | SHA-256 hash, identity id/type, role, label, revoked_at                                                                                                | `TokenManagerService` via operator CLI                   |
| Projects                                                    | in-memory registry from `PRODUCER_PROJECTS_FILE` | id, repo path, branch                                                                                                                                  | `loadProjectsFile` at boot (no persistence)              |
| Signing key                                                 | environment file (`AIR_SIGNING_KEY_FILE`)        | PKCS8 PEM, mode 0600                                                                                                                                   | operator (`npm run keygen`)                              |
| Runtime logs                                                | stdout                                           | JSON lines, secrets redacted                                                                                                                           | `JsonLoggerService`                                      |

## Structural debt

| Debt                                                                        | Cost today                                      | What would resolve it                                                   |
| --------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------- |
| Units of the same conversation arriving in different batches are not merged | A reply ingested later starts a new unit        | Cross-batch unit merge keyed by container/thread in the unit repository |
| Ordering by `occurred_at` in SQL compares strings                           | Non-UTC offsets sort wrong within a unit        | Normalize timestamps to UTC ISO on ingest                               |
| No request body size limit or rate limiting in the HTTP server              | Large bodies or floods hit the MCP handler      | Limits in Caddy, or a body guard in the adapter                         |
| Tokens do not expire                                                        | Long-lived agent credentials                    | Optional expiry column and rotation job                                 |
| Single-writer sqlite                                                        | Concurrent multi-process deploys unsupported    | Only one server instance per store (documented rule)                    |
| Dedupe matches normalized wording only                                      | Same claim rephrased stays a separate candidate | Semantic dedupe with human-visible linkage                              |
