# Rotate the signing key

> Severity: alta · Target time: 15 min

## Trigger

- The private key may have leaked or its file was exposed.
- Scheduled key rotation.
- Consumers need a new public key to verify receipts.

## Impact

New receipts must be signed with the new key. Receipts already issued remain
verifiable with the old public key: rotating does not invalidate them.

## Quick decision

| If                               | Then                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Key leaked or suspected          | rotate now and tell consumers to stop trusting the old public key for receipts issued after the rotation time |
| Scheduled rotation               | rotate without a maintenance window; the server re-reads the key on restart                                   |
| Only the old public key was lost | no rotation needed: derive it again from the private key file (see step 4)                                    |

## Steps

### 1. Generate the new key

```bash
cd /srv/producer/app
npm run keygen -- --out /srv/producer/store/signing-new.pem --key-id producer-2
```

Expected output JSON: `key_id: "producer-2"`, `key_file`, `public_key`
(base64url, 43 chars). The file is written with mode 0600.

### 2. Point the environment at the new key and key id

```bash
sudo -iu producer sed -i \
  -e 's/^AIR_KEY_ID=.*/AIR_KEY_ID=producer-2/' \
  -e 's#^AIR_SIGNING_KEY_FILE=.*#AIR_SIGNING_KEY_FILE=/srv/producer/store/signing-new.pem#' \
  /srv/producer/app/.env
```

### 3. Restart the service

```bash
sudo -iu producer systemctl --user restart agent-intake-producer
sudo -iu producer journalctl --user -u agent-intake-producer -n 20 --no-pager
```

Expected: `server.listening` in the last lines; no `key` loading errors.

### 4. Publish the new public key

Share the `public_key` printed by `keygen` with every consumer of `air-verify`.
To print it again from the file:

```bash
cd /srv/producer/app
node -e '
const { createPublicKey } = require("node:crypto");
const fs = require("node:fs");
const key = createPublicKey(fs.readFileSync("/srv/producer/store/signing-new.pem", "utf8"));
const der = key.export({ format: "der", type: "spki" });
console.log(Buffer.from(der.subarray(der.length - 32)).toString("base64url"));
'
```

### 5. Verify a receipt signed with the new key

```bash
sudo -iu producer node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("/srv/producer/store/producer.sqlite", { readOnly: true });
const row = db.prepare("select receipt_json from receipts order by created_at desc limit 1").get();
console.log(row.receipt_json); db.close();' > /tmp/latest-receipt.json
npx air-verify /tmp/latest-receipt.json --key <NEW_PUBLIC_KEY> --strict; echo "exit=$?"
```

Expected `exit=0`. The receipt's `integrity.signatures[0].key_id` is
`producer-2`.

## Verification

`echo exit=0` from `air-verify` with the new public key, and `key_id` matching
the new id in a freshly emitted receipt.

## Rollback

Restore the old `.env` lines (`AIR_KEY_ID` and `AIR_SIGNING_KEY_FILE`), remove
`signing-new.pem`, and restart:

```bash
sudo -iu producer systemctl --user restart agent-intake-producer
```

Receipts issued while the new key was active keep being verified with the new
public key; rollback does not re-sign them.

## Register

Record the rotation time, the new `key_id`, the new public key and who
consumed it. Delete the compromised key file once consumers switched.

## What not to do

- Do not delete the old key file while receipts signed with it still need
  forensic comparison; old receipts only need the old _public_ key to verify.
- Do not overwrite the key in place with `--force`: generate a new file and
  switch the environment so the rollback path exists.
- Do not give the same key id to two different keys.
