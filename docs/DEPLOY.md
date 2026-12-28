# Deploy runbook (VPS)

The producer runs as a single Node process on a VPS. It binds to localhost and
is published through a TLS reverse proxy; every MCP client connects to the same
instance with its own bearer token.

## Prerequisites

- Node.js >= 24 and git on the VPS
- A domain name pointing to the VPS (for TLS)
- Caddy for automatic certificates (or any TLS-terminating proxy)

## Setup

```bash
sudo adduser --system --group --home /srv/producer producer
sudo -iu producer
git clone <repo-url> /srv/producer/app
cd /srv/producer/app
npm ci
npm run build
npm run keygen -- --out /srv/producer/store/signing.pem --key-id producer-1
```

`keygen` prints the public key (base64url, 32 bytes). Publish it to whoever
verifies receipts: they run `npx air-verify <receipt> --key <public-key> --strict`.

Create `/srv/producer/app/.env`:

```dotenv
PRODUCER_STORE=/srv/producer/store/producer.sqlite
HOST=127.0.0.1
PORT=8787
AIR_KEY_ID=producer-1
AIR_SIGNING_KEY_FILE=/srv/producer/store/signing.pem
AIR_SIGNER_ID=intake-producer@0.1
PRODUCER_PROJECTS_FILE=/srv/producer/projects.json
```

`projects.json` lists the repositories workers and the ref checker may
investigate (the repo is read-only for the service):

```json
{
  "projects": [
    { "id": "example-project", "repo": "/srv/producer/repos/example-project", "branch": "main" }
  ]
}
```

Issue one token per client — the token decides the identity and the role, and
only that role's tools are exposed to it:

```bash
npm run token -- issue --id discord-bot --type agent --role ingest --label discord
npm run token -- issue --id worker-vps --type agent --role worker --label vps
npm run token -- issue --id nv1ruz --type human --role human --label me
npm run token -- issue --id ops-reader --type agent --role reader --label dashboard
```

The raw token is printed once and only its hash is stored. Revoke or inspect:

```bash
npm run token -- whoami <token>
npm run token -- revoke <token>
```

## systemd (user unit)

`~producer/.config/systemd/user/agent-intake-producer.service`:

```ini
[Unit]
Description=agent-intake-producer MCP server
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/srv/producer/app
EnvironmentFile=/srv/producer/app/.env
ExecStart=/usr/bin/node dist/server/main.mjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=default.target
```

```bash
sudo loginctl enable-linger producer
systemctl --user daemon-reload
systemctl --user enable --now agent-intake-producer
journalctl --user -u agent-intake-producer -f
```

Logs are JSON lines on stdout; secrets are redacted before they are written.

## TLS reverse proxy (Caddy)

`/etc/caddy/Caddyfile`:

```caddyfile
producer.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

```bash
sudo systemctl reload caddy
```

Keep port 8787 bound to `127.0.0.1` and open only 80/443 on the firewall.
Clients connect to `https://producer.example.com/mcp` with
`Authorization: Bearer <token>`. Requests without a valid token get `401`.

## Smoke check

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8787/mcp
# 401 — the server is up and requires a token
```

## Backup and rollback

The store is a single sqlite file (`PRODUCER_STORE`). Stop the service, copy
`/srv/producer/store/producer.sqlite` and restart:

```bash
systemctl --user stop agent-intake-producer
cp /srv/producer/store/producer.sqlite /srv/producer/store/producer.sqlite.$(date +%F)
systemctl --user start agent-intake-producer
```

Rolling back a release: `git checkout <previous-sha> && npm ci && npm run build`
and restart the unit. The store schema is additive; keep a backup before a
deploy that introduces tables.

## Troubleshooting

For incident procedures see the [playbooks index](playbooks/README.md).

| Symptom                                              | Cause                                           | Fix                                                             |
| ---------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------- |
| `401` on every request                               | missing, revoked or wrong token                 | `npm run token -- whoami <token>`; issue a new token            |
| `404` or `405`                                       | wrong path or method                            | clients must `POST /mcp`                                        |
| `{ok:false, code:"auth.forbidden"}` from a tool      | token role does not include that tool           | issue a token with the right role                               |
| `{ok:false, code:"lease.expired"}`                   | the unit lease TTL passed                       | `unit_take` again; the unit returned to pending                 |
| start fails with `AIR_KEY_ID`/`AIR_SIGNING_KEY_FILE` | missing signing environment                     | check `.env` and key file permissions (`600`, owner `producer`) |
| store locked / write errors                          | second process on the same sqlite file          | run exactly one server instance per `PRODUCER_STORE`            |
| units stuck pending or leased                        | lease TTL, wrong project filter, crashed worker | [stuck units playbook](playbooks/stuck-units.md)                |
| need to rotate the signing key                       | key leaked or scheduled rotation                | [rotate signing key playbook](playbooks/rotate-signing-key.md)  |
