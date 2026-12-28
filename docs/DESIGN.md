# agent-intake-producer — design

Turns raw channel material into verifiable intake candidates: agents push
records into a normalized feed, the producer turns units into signed AIR
receipts, and a human decides the next morning.

This document is the authoritative source for decisions. If something is not
here, it is not decided.

## Objective

- Convert a day of raw material from any number of channels into candidates
  with citable evidence and explicit claim strength, ready for a human decision.
- Emit AIR receipts that any consumer can verify offline with `air-verify
  --strict`, without trusting this program.
- Let any agent, on any machine, ingest or produce receipts without knowing the
  contract and without being able to break its invariants.

## Non-goals

- Create, assign, prioritize or close tickets; talk to a tracker.
- Solve the reported work, or delegate it.
- Define the receipt or feed formats: they belong to
  `@nv1ruz/agent-intake-receipt`.
- Evaluate trust in signing keys: that is the consumer's policy.
- Authenticate humans with SSO: operator-issued tokens only.

## Decisions

| Decision            | Value                                                                                                                                                                                            | Reason                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Shape               | MCP server with state on one VPS instance; agents are clients through tools                                                                                                                      | Channels are heterogeneous remote agents; one point concentrates truth and enforcement                                                |
| Contract            | Consumer of `@nv1ruz/agent-intake-receipt` (AIR v1.0 + `air-feed/v1`); never reimplemented                                                                                                       | The contract evolves on its own; the producer only emits valid documents                                                              |
| Architecture        | Hexagonal + DDD, single `intake` bounded context: domain (entities, DTOs, ports, pure services), application (use cases), infrastructure (repositories, external services, MCP and CLI adapters) | Keeps rules, orchestration and details separated; each layer is testable on its own                                                   |
| Identity            | Bearer token issued by the operator CLI; only its SHA-256 hash is stored; roles `ingest`, `worker`, `human`, `reader`                                                                            | Agents are untrusted clients; the role narrows what a leaked token can reach                                                          |
| Roles               | Tool visibility is filtered per role in the MCP session; use cases re-check the role (`auth.forbidden`)                                                                                          | Defense in depth: a client without the role cannot even see the tool                                                                  |
| Batch               | Each `feed_ingest` is one `air-feed/v1` document with its own feed id, record count and Merkle root                                                                                              | The root is computed over a closed set; `lineage.feed_commitments[]` is an array because a unit may cite records from several batches |
| Idempotency         | Ingest is idempotent by record source identity (`source.system/type/id`); repeated submits cannot duplicate a unit                                                                               | Retries and repeated agents must not create records, receipts or decisions twice                                                      |
| Proposal vs receipt | The agent submits a proposal; the producer composes the receipt (actor, lineage, cost, timestamps, integrity)                                                                                    | The agent cannot lie about actor, lineage, cost or times                                                                              |
| Unit                | A conversation thread (via `links.thread`/`reply_to`) or a container segment whose gaps stay under one hour                                                                                      | “It doesn't work” alone is not signal; the thread is                                                                                  |
| Lease               | `unit_take` claims one unit with a token and TTL (default 900 s, max 86400 s); a lost lease returns to pending                                                                                   | Many workers take one unit at a time; a dead agent never blocks a unit                                                                |
| Signing             | Ed25519 in the server; `AIR_KEY_ID` + private key from environment; `attests: "observed"`                                                                                                        | The private key is never shared or exposed to clients                                                                                 |
| Ref verification    | Inside `unit_submit`, the producer checks each `finding.ref` against the cloned project repo with identity `service:ref-checker` and `evidence_source: "system_of_record"`                       | Avoids self-verification; the check proves the ref exists at the cited commit, not that the claim is true                             |
| Claim strength      | Derived with the contract's `highestSupportedAgentIntakeClaimLevel`; the ladder is cumulative                                                                                                    | The receipt never claims more strength than its fields support                                                                        |
| Acceptance          | `candidate_decide` requires a human identity and emits a new receipt that supersedes the original; the producer is the side that signs, the human is `outcome.acceptance.actor`                  | The original receipt stays immutable; the contract forbids self-acceptance                                                            |
| Candidate identity  | Normalized statement (NFKD, lowercase, alphanumeric words) plus project                                                                                                                          | Same complaint phrased the same way is one candidate across runs                                                                      |
| Dedupe              | A mention of an open candidate becomes a `duplicate` receipt and adds evidence/mentions; a dismissed candidate reopens only with an unseen evidence source; an accepted candidate stays closed   | Avoids daily resurrection and spam                                                                                                    |
| State               | `node:sqlite` (WAL), one file: batches, records, units, leases, receipts, candidates, evidence, tokens                                                                                           | One writer (the MCP process); backup is one file                                                                                      |
| Write atomicity     | Application-level `IUnitOfWork` port around multi-repository writes plus one in-process write lock                                                                                               | Handlers are async (hashing, signing); check-then-insert sequences need serialization and transaction boundaries                      |
| Redaction           | JSON-lines logger redacts sensitive field names and registered secrets (signing key, each line of it)                                                                                            | A secret must never reach logs, tool responses or the store                                                                           |
| Tool surface        | Seven tools named `resource_verb`; uniform envelope `{ok:true,...}` or `{ok:false, issues:[...]}`; complete input schemas with field descriptions                                                | A small, self-describing surface: clients do not guess which tool to call                                                             |
| Deployment          | VPS with `systemd --user` and Caddy TLS; the server listens on localhost                                                                                                                         | TLS and process supervision are operational concerns, not server code                                                                 |

## Discarded alternatives

| Alternative                                       | Why not                                                                                                  |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Cron job with one adapter per source in this repo | Channels are already handled by agents; a fixed window forces a central schedule and per-source adapters |
| One receipt per run with N candidates             | Forces one claim level for all and loses noise/decided records                                           |
| Producer builds the full receipt in the client    | The client could lie about actor, lineage, timestamps and cost                                           |
| Client signs receipts                             | The private key would have to live on every client machine                                               |
| Stateless validator MCP                           | Feed, units, leases and receipts need an owner                                                           |
| One sqlite file per machine                       | Breaks single source of truth and atomic unit reservation                                                |
| Dedupe/state inside receipts                      | Receipts are immutable evidence; state belongs to the store                                              |
| Producer creates or prioritizes tickets           | That is the human decision of the morning                                                                |
| Shared token per role                             | Identities collide and decisions cannot be audited                                                       |
| OAuth/OIDC IdP for a single operator              | Operational burden without a second principal; tokens with roles suffice                                 |
| Storing raw tokens                                | A store leak would hand out live credentials; only hashes are kept                                       |
| Re-validating/hashing AIR by hand                 | Guaranteed drift; the contract package does it                                                           |

## Invariants

1. Every emitted receipt passes `validateAgentIntakeReceipt` and, signed,
   `air-verify --strict` with exit 0.
2. Every stored batch passes `validateAirFeedDocument` and its commitment root
   is recomputed and verified before persisting.
3. Clients never write receipts: actor, lineage, cost, timestamps and integrity
   are composed by the producer.
4. The `actor` of claim receipts and `outcome.acceptance.actor` derive from
   the authenticated identity, never from tool input; a decision receipt's
   `actor` is the producer signing identity and `verifier.actor` is the fixed
   service identity `service:ref-checker`.
5. `claim_level: "grounded"` only with a passed check whose verifier identity
   differs from the receipt actor, and only once the cumulative ladder
   (`corroborated`, verdict, findings) is satisfied.
6. `outcome.acceptance` only from a human token, never from an agent.
7. Stored receipts are append-only (enforced by sqlite triggers).
8. The private key never leaves the server environment: not in responses, not
   in the store, not in logs.
9. Repeating an ingest with the same source ids creates no new records or
   batches; concurrent takes never return the same unit; one candidate has at
   most one open row and one decision receipt.
10. `evidence[].excerpt` is a literal substring of the cited record text.
11. A unit has one owner while its lease is valid.
12. Domain and application code does not import zod, sqlite, HTTP or the MCP
    SDK (enforced by review and a grep check in verification).

## Accepted risks

| Risk                                                           | Why accepted                                                                                 | Reopens when                                         |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Detection quality depends on the agent/model                   | A human reviews in the morning and noise leaves a receipt; false negatives are the real cost | A real claim is missed across several runs           |
| `grounded` proves the ref exists, not that the claim is true   | Best available verification without a third party; the level is explicit                     | A consumer requires semantic verification            |
| Raw text and excerpts live in the server store                 | It is the evidence backing each candidate; store is local and not versioned                  | The store is published or shared with sensitive data |
| Token compromise allows ingest, unit take or (human) decisions | Operator-issued tokens with roles narrow blast radius; revocation is one command             | Leak confirmed; rotate                               |
| Single point of failure (VPS + sqlite)                         | Expected usage; no HA requirement                                                            | Ingestion cannot wait or a second writer appears     |
| Public endpoint surface                                        | TLS plus auth required; bind localhost; only 80/443 open                                     | Exposed without TLS                                  |
| Statements dedupe by normalized wording, not semantics         | Deterministic and testable; no model in the identity path                                    | Rephrased duplicates become common                   |

## Open questions

- Retention policy for raw feed text and excerpts.
- Optional markdown rendering of `candidate_list` in a client.
- Human auth beyond operator-issued tokens if a second operator appears.
