# agent-intake-producer

MCP server with state that turns raw channel material (Discord, WhatsApp,
Telegram, email, logs…) into **signed AIR intake receipts** and a morning
candidate list. Channel agents push records into a normalized feed; producer
agents take one unit at a time, classify and investigate it; humans accept or
dismiss candidates the next day.

The AIR receipt and feed contracts come from
[`@nv1ruz/agent-intake-receipt`](https://www.npmjs.com/package/@nv1ruz/agent-intake-receipt)
and are consumed as a library — nothing about the contract is reimplemented here.

## Requirements

- Node.js >= 24 (uses `node:sqlite`, `node:crypto`)
- git (for read-only ref checks against project repositories)

## Quick start

```bash
npm ci
npm run build
npm run keygen -- --out store/signing.pem --key-id producer-1
cp .env.example .env
```

Edit `.env` if needed, then issue one token per client (each token carries its
identity and role, and only its own tools are exposed to it):

```bash
npm run token -- issue --id discord-bot --type agent --role ingest --label discord
npm run token -- issue --id worker-local --type agent --role worker --label laptop
npm run token -- issue --id nv1ruz --type human --role human --label me
npm run token -- issue --id ops-reader --type agent --role reader --label dashboard
```

Start the server (listens on `HOST:PORT`, path `/mcp`, bearer auth):

```bash
npm start
```

Connect any MCP client over Streamable HTTP to `http://127.0.0.1:8787/mcp`
with `Authorization: Bearer <token>`. A minimal call flow: `feed_ingest` →
`unit_take` → `unit_submit` → `candidate_list` → `candidate_decide` →
`receipt_get`.

## Tools

| Tool               | Role              | What it does                                                                                                                                 |
| ------------------ | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `feed_ingest`      | `ingest`          | Validate records, build one committed `air-feed/v1` batch with its Merkle root, store them, group into units. Idempotent by source identity. |
| `unit_take`        | `worker`          | Lease the oldest pending unit (optionally for one project) with a TTL and return its records and repository.                                 |
| `unit_submit`      | `worker`          | Submit the proposal for a leased unit; the server checks finding refs against the repo, composes, hashes, signs and stores the receipts.     |
| `candidate_list`   | `human`, `reader` | List open candidates with title, class, project, claim level, mentions and evidence.                                                         |
| `candidate_decide` | `human`           | Accept or reject a candidate as a new signed receipt that supersedes the original.                                                           |
| `receipt_get`      | `human`, `reader` | Return a stored receipt verbatim, ready for `air-verify --strict`.                                                                           |
| `status`           | `human`, `reader` | Counters for pending/leased/done units, receipts, open candidates and last ingest.                                                           |

Every tool answers a uniform JSON envelope: `{ ok: true, ... }` or
`{ ok: false, issues: [...] }`.

## Verification

```bash
npm run typecheck && npm run lint && npm test
```

Receipts are verified offline with the contract CLI:

```bash
npx air-verify receipt.json --key <public-key-base64url> --strict
```

## Deploy

See [docs/DEPLOY.md](docs/DEPLOY.md) for the VPS runbook (systemd user unit,
Caddy TLS, tokens, projects config, backups and troubleshooting).
