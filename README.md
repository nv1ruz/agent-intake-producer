# agent-intake-producer

MCP server with state that turns raw channel material (Discord, WhatsApp,
Telegram, email, logs…) into **signed AIR intake receipts** and a morning
candidate list. Channel agents push records into a normalized feed; producer
agents take one unit at a time, classify and investigate it; humans accept or
dismiss candidates the next day.

- Status: alpha — 0.1.0
- Requirements: Node.js >= 24, git
- License: MIT

## Install

```bash
npm ci && npm run build
```

Installs dependencies and compiles the entrypoints into `dist/`.

## Minimal run

```bash
npm run keygen -- --out store/signing.pem --key-id producer-1
cp .env.example .env
npm run token -- issue --id local-worker --type agent --role worker --label smoke
npm start
```

`keygen` writes a 0600 Ed25519 key and prints the public key; `token` prints a
bearer token once (only its hash is stored); `start` listens on
`127.0.0.1:8787` with `/mcp` accepting that token. `start` and `token` load
`.env` when present. Change `AIR_KEY_ID` in `.env` to match the key id you
generated.

## Documentation

| I need                                      | Read                                              |
| ------------------------------------------- | ------------------------------------------------- |
| What was decided and why                    | [Design](docs/DESIGN.md)                          |
| How the code is wired                       | [Architecture](docs/ARCHITECTURE.md)              |
| Connect a client end to end                 | [Integration](docs/INTEGRATION.md)                |
| Tools, fields, error codes, CLI, env        | [Reference](docs/REFERENCE.md)                    |
| Database schema (tables, keys, constraints) | [database-schema.dbml](docs/database-schema.dbml) |
| Rules for changing the code                 | [Development](docs/DEVELOPMENT.md)                |
| How to know it works                        | [Verification](docs/VERIFICATION.md)              |
| Deploy on a VPS                             | [Deploy](docs/DEPLOY.md)                          |
| React to a production symptom               | [Playbooks](docs/playbooks/README.md)             |
| Secrets, tokens, reporting                  | [Security](docs/SECURITY.md)                      |

## Scope

- It does not create, assign, prioritize or close tickets, and never talks to a
  tracker.
- It does not resolve work: it ends at the candidate and the human decision.
- It does not authenticate humans with SSO: tokens are issued by the operator.
