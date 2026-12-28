# Integration

Connect an MCP client to a running producer and complete the flow from ingest to
an accepted candidate with verifiable receipts. The client only needs an HTTPS
endpoint and a bearer token.

## Before you start

- A running producer endpoint, e.g. `https://producer.example.com/mcp`
  (see [Deploy](DEPLOY.md)).
- One operator-issued token per identity: `ingest`, `worker`, `human` or
  `reader`.
- An MCP client that speaks **Streamable HTTP** (`POST /mcp`, JSON-RPC 2.0).
- A local clone of the project repository if your worker investigates refs.

You do **not** need: an AIR validator implementation, the private signing key,
a database driver or a tracker integration. The producer consumes the AIR
contract and signs receipts.

## How it works

```mermaid
sequenceDiagram
  participant A as Channel agent (ingest)
  participant W as Worker agent (worker)
  participant H as Human client (human)
  participant P as Producer MCP
  A->>P: feed_ingest -> batch committed
  W->>P: unit_take -> lease + records
  W->>P: unit_submit -> signed AIR receipt(s)
  H->>P: candidate_list -> open candidates
  H->>P: candidate_decide -> superseding receipt
  H->>P: receipt_get -> verify offline with air-verify
```

Each step is one MCP tool call; every tool answers the same envelope:
`{ "ok": true, ... }` or `{ "ok": false, "issues": [ { "code", "message", "path?" } ] }`
(returned as the text content of the MCP tool result).

## Full path

### 1. Authenticate

Send the token on every request:

```http
POST /mcp HTTP/1.1
Host: producer.example.com
Authorization: Bearer <token>
Content-Type: application/json
Accept: application/json, text/event-stream
```

Without a valid token the server answers `401` (`WWW-Authenticate: Bearer`).
Wrong path is `404`; any method other than POST is `405`. Issue tokens with
`npm run token -- issue --id <id> --type <agent|human> --role <role>` (see
[Reference](REFERENCE.md)).

### 2. Ingest records (`ingest` token)

```json
{
  "method": "tools/call",
  "params": {
    "name": "feed_ingest",
    "arguments": {
      "source": { "system": "discord", "type": "channel", "id": "soporte" },
      "scope": { "project": { "system": "git", "type": "repository", "id": "nv1-ai" } },
      "records": [
        {
          "id": "m1",
          "source": { "system": "discord", "type": "message", "id": "1180000000000000001" },
          "container": { "system": "discord", "type": "channel", "id": "soporte" },
          "author": { "type": "human", "id": "discord:4711" },
          "occurred_at": "2026-03-09T14:31:00Z",
          "text": "cuando exporto el reporte semanal a PDF me sale sin fechas"
        }
      ]
    }
  }
}
```

```json
{
  "ok": true,
  "batch_id": "3a0b0e9c-2d2a-4e6f-9c1e-6b1a2f4c5d6e",
  "feed_id": "discord:soporte:3a0b0e9c-2d2a-4e6f-9c1e-6b1a2f4c5d6e",
  "root": "5857e2211e2348718b82d8c602c5e113aa7a50a41254c41c3cecd79f45ae0a48",
  "record_count": 1,
  "accepted": 1,
  "duplicated": 0
}
```

A second call with the same record `source` identities answers
`accepted: 0`, `duplicated: N`, `batch_id: null` and writes nothing.

### 3. Take a unit (`worker` token)

```json
{ "method": "tools/call", "params": { "name": "unit_take", "arguments": { "project": "nv1-ai" } } }
```

```json
{
  "ok": true,
  "lease_token": "0d5e1a62-9b6d-4a54-9a0e-6a2b1c4d5e6f",
  "expires_at": "2026-03-10T02:15:00.000Z",
  "unit": {
    "id": "5b9e1c2d-3f4a-4b6c-8d7e-9f0a1b2c3d4e",
    "project": { "id": "nv1-ai", "repo": "/srv/producer/repos/nv1-ai", "branch": "main" },
    "records": [
      {
        "uid": "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a",
        "id": "m1",
        "source": { "system": "discord", "type": "message", "id": "1180000000000000001" },
        "container": { "system": "discord", "type": "channel", "id": "soporte" },
        "author": { "type": "human", "id": "discord:4711" },
        "occurred_at": "2026-03-09T14:31:00Z",
        "text": "cuando exporto el reporte semanal a PDF me sale sin fechas"
      }
    ]
  }
}
```

If nothing is pending the result is `{ "ok": true, "unit": null, "lease_token": null, "expires_at": null }`.
If the unit's project is not registered in the server's projects file,
`unit.project` is `null` and no ref check will run for it.

### 4. Submit the proposal (`worker` token)

```json
{
  "method": "tools/call",
  "params": {
    "name": "unit_submit",
    "arguments": {
      "lease_token": "0d5e1a62-9b6d-4a54-9a0e-6a2b1c4d5e6f",
      "result": {
        "claims": [
          {
            "statement": "The weekly PDF report ships without dates.",
            "class": "bug",
            "evidence": [
              {
                "record_uid": "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a",
                "excerpt": "sin fechas"
              }
            ],
            "verdict": "located",
            "findings": [
              {
                "ref": {
                  "system": "git",
                  "type": "file",
                  "id": "src/reports/pdf.ts",
                  "version": "<commit sha>"
                },
                "note": "The renderer drops the date header when the report is weekly."
              }
            ]
          }
        ]
      }
    }
  }
}
```

For a unit with no actionable claim send
`"result": { "disposition": "noise", "summary": "...", "statement": "...", "class": "question" }`.

```json
{
  "ok": true,
  "receipts": [
    {
      "receipt_id": "rcpt-1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
      "claim_level": "grounded",
      "content_hash": "7c1e0a44b2a5a2a8f3fd9d6e8f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a"
    }
  ]
}
```

`claim_level` follows the AIR ladder (`asserted < cited < corroborated <
grounded < accepted < ticketed`): the producer sets the strongest level the
fields support. A pass of the ref check adds a `code_reference` evidence and
lets a corroborated claim reach `grounded`; a missing ref or an unconfigured
repository leaves it lower. Rejections return `{ "ok": false, "issues": [...] }`
and **leave the unit leased** so the worker can retry with the same token until
the TTL.

### 5. Review and decide (`human` token)

```json
{
  "method": "tools/call",
  "params": { "name": "candidate_list", "arguments": { "project": "nv1-ai" } }
}
```

```json
{
  "ok": true,
  "candidates": [
    {
      "receipt_id": "rcpt-1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
      "title": "The weekly PDF report ships without dates.",
      "summary": "The weekly PDF report ships without dates.",
      "class": "bug",
      "project": "nv1-ai",
      "claim_level": "grounded",
      "mentions": 1,
      "created_at": "2026-03-10T02:01:00.000Z",
      "evidence": [
        {
          "id": "ev-1",
          "kind": "source_record",
          "origin": "human_attestation",
          "summary": "Feed record m1 from discord",
          "ref": { "system": "discord", "type": "message", "id": "1180000000000000001" },
          "excerpt": "sin fechas"
        }
      ]
    }
  ]
}
```

```json
{
  "method": "tools/call",
  "params": {
    "name": "candidate_decide",
    "arguments": {
      "receipt_id": "rcpt-1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
      "decision": "accepted",
      "notes": "Confirmed by the morning review."
    }
  }
}
```

The result is `{ "ok": true, "receipt": { ...a new AIR receipt... } }`: the
producer is the `actor`, the human is `outcome.acceptance.actor`, the original
appears in `lineage.parent_receipt_refs` and `lineage.references` with
relationship `supersedes`. Accepting a candidate that was only `cited` keeps
`claim_level: "cited"` while recording the acceptance.

### 6. Verify offline

Fetch any stored receipt with `receipt_get` (`{ "receipt_id": "..." }`) and
verify it with the contract CLI and the producer's public key:

```bash
npx air-verify receipt.json --key <public-key-base64url> --strict
# exit 0 = valid and strict claim level supported
```

## Limits

| Limit                                     | Value                                            | When exceeded                      |
| ----------------------------------------- | ------------------------------------------------ | ---------------------------------- |
| `feed_ingest.records`                     | 1..10000 per call (AIR feed max)                 | `INVALID` with the validator issue |
| `unit_submit` claims                      | 1..1000 per call                                 | zod `input.invalid`                |
| `claim.evidence` / `findings` / `missing` | up to 1000 items each                            | zod `input.invalid`                |
| `unit_take.lease_seconds`                 | 1..86400 (default 900)                           | zod `input.invalid`                |
| `candidate_list.limit`                    | 1..200 (default 50)                              | zod `input.invalid`                |
| String fields                             | ids/short up to 512 chars, long text up to 20000 | zod `input.invalid`                |
| Strict objects                            | unknown properties rejected                      | zod `input.invalid`                |
| HTTP body size / rate                     | no limit in the server; enforce in the proxy     | proxy error (`413`/`429`)          |

## Versioning and compatibility

- The MCP surface is versioned with the package (`0.1.0`). Tool names, role
  assignments and envelope shape change only with a version bump.
- AIR receipts are `agent-intake-receipt/v1.0` and feed documents are
  `air-feed/v1`, owned by `@nv1ruz/agent-intake-receipt`; consumers verify with
  `air-verify`, not with producer code.
- The full machine-readable input schema of every tool is generated in
  [tools.schema.json](tools.schema.json) (`npm run docs:schemas`).

## Go-live checklist

- [ ] `curl -s -o /dev/null -w '%{http_code}' -X POST https://<host>/mcp` returns `401`.
- [ ] Each client uses its own token; an `ingest` token sees only `feed_ingest`
      in `tools/list`.
- [ ] `feed_ingest` of one record returns `ok:true` and a `root`.
- [ ] `unit_take` returns a unit whose `project.repo` exists on the VPS mirror.
- [ ] `unit_submit` of a claim with a valid git ref returns `claim_level: "grounded"`.
- [ ] A receipt fetched with `receipt_get` passes `air-verify --strict` with exit 0.
- [ ] `candidate_decide` with a human token returns `accepted`; with an agent
      token it is not visible in `tools/list`.

## Frequent errors

| Symptom                                                        | Probable cause                                             | Action                                             |
| -------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------- |
| HTTP `401`                                                     | missing, revoked or wrong token                            | `npm run token -- whoami <token>`; issue a new one |
| HTTP `404` / `405`                                             | wrong path or method                                       | POST to `/mcp`                                     |
| MCP error `Tool X not found`                                   | the token's role does not expose that tool                 | issue a token with the right role                  |
| `{ok:false, issues:[{"code":"lease.expired"}]}`                | lease TTL elapsed                                          | `unit_take` again; the unit returned to pending    |
| `{ok:false, issues:[{"code":"evidence.excerpt_not_literal"}]}` | excerpt is not a literal substring of the cited record     | copy the exact text of the record                  |
| `{ok:false, issues:[{"code":"evidence.record_not_in_unit"}]}`  | cited `record_uid` is not in the leased unit               | use a `uid` from the `unit_take` result            |
| `{ok:false, issues:[{"code":"candidate.already_decided"}]}`    | candidate already accepted/rejected                        | list candidates again; nothing to decide           |
| `{ok:false, issues:[{"code":"input.invalid"}]}`                | zod rejected the input (extra field, missing field, bound) | read the schema in `tools.schema.json`             |
