# Security

Trust boundaries, secret handling and reporting for the producer. Decisions and
their rationale live in [DESIGN.md](DESIGN.md).

## Trust model

- **Clients are untrusted.** Agents authenticate with a bearer token; the token
  identity and role are the only claims the server accepts. Tool arguments can
  never set `actor`, `verifier.actor` or `outcome.acceptance.actor`.
- **The producer is the signing authority.** The Ed25519 private key lives only
  in the server environment; clients only receive signed receipts.
- **Verification is independent.** Ref checks run inside the producer with the
  service identity `service:ref-checker`, distinct from the receipt actor, so a
  worker cannot self-verify a `grounded` claim.
- **Human decisions require a human token.** The `human` role is issued only
  with `--type human`; an accepted decision is a new receipt and never mutates
  the original.

## Secrets

| Secret              | Where it lives                                                           | Rules                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Ed25519 private key | `AIR_SIGNING_KEY_FILE` (0600, owner of the service) or `AIR_SIGNING_KEY` | never committed (`.env*`, `*.pem`, `*.key` ignored); generated with `npm run keygen`; refuses to overwrite without `--force` |
| Public key          | published to consumers for `air-verify`                                  | not secret                                                                                                                   |
| Bearer tokens       | only SHA-256 hashes are stored in sqlite                                 | raw value printed once on issue; revoke with `npm run token -- revoke <token>`                                               |
| `.env`              | server filesystem, mode 600                                              | not in git; `.env.example` documents the names without values                                                                |

`JsonLoggerService` redacts sensitive field names (`private`, `secret`,
`signing`, `password`, `token`, `authorization`, `api_key`, `credential`) and
every registered secret value (the signing key and each of its lines) before a
log line is written. Tool responses never include key material, and the store
never contains the raw key or raw tokens.

## Tokens and roles

| Role     | Can do                                                        |
| -------- | ------------------------------------------------------------- |
| `ingest` | `feed_ingest`                                                 |
| `worker` | `unit_take`, `unit_submit`                                    |
| `human`  | `candidate_list`, `candidate_decide`, `receipt_get`, `status` |
| `reader` | `candidate_list`, `receipt_get`, `status`                     |

`service` identities are internal and receive no client token. A leaked token
is bounded by its role; rotation is issue-new + revoke-old (no expiry today,
listed as accepted risk). The server binds to `127.0.0.1` behind Caddy TLS; do
not expose the Node port directly.

## Data

- The feed stores raw source text and authors in the local sqlite store; the
  receipts keep the literal excerpts cited as evidence. Nothing in `store/`,
  `.env` or raw data is versioned in git.
- Treat the store as sensitive: it holds channel content and personal
  identifiers from the sources. Restrict filesystem access to the service user.
- Verification is offline: consumers only need the public key and
  `air-verify`, never database access.

## Reporting

Report vulnerabilities or suspected leaks privately to the repository owner.
Include the endpoint, token role involved (never the token value) and the
observed effect. On a suspected token leak: revoke the token, issue a new one,
inspect `journalctl --user -u agent-intake-producer` for unexpected calls. On a
signed-key leak: treat all receipts signed until rotation as untrusted by
consumers and publish a new public key (see
[rotate the signing key](playbooks/rotate-signing-key.md)).
