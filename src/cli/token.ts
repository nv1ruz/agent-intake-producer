import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { authenticate, type IdentityType, issueToken, type Role, revokeToken } from '../auth.js';
import { openStore } from '../store/db.js';

const USAGE = `usage:
  token issue --id <id> --type <agent|human> --role <ingest|worker|human|reader> [--label <label>]
  token revoke <token>
  token whoami <token>`;

function parseFlags(args: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith('--') || value === undefined) {
      throw new Error(`invalid argument: ${key ?? ''}`);
    }
    flags[key.slice(2)] = value;
  }
  return flags;
}

function main(argv: string[]): number {
  const storePath = process.env.PRODUCER_STORE ?? 'store/producer.sqlite';
  mkdirSync(dirname(storePath), { recursive: true });
  const store = openStore(storePath);
  try {
    const [command, ...rest] = argv;
    if (command === 'issue') {
      const flags = parseFlags(rest);
      const { id, type, role, label } = flags;
      if (!id || !type || !role) {
        console.error(USAGE);
        return 64;
      }
      const token = issueToken(store, {
        id,
        type: type as IdentityType,
        role: role as Role,
        ...(label ? { label } : {}),
      });
      console.log(token);
      return 0;
    }
    if (command === 'revoke') {
      const token = rest[0];
      if (!token) {
        console.error(USAGE);
        return 64;
      }
      revokeToken(store, token);
      console.log('revoked');
      return 0;
    }
    if (command === 'whoami') {
      const token = rest[0];
      const identity = token ? authenticate(store, token) : null;
      console.log(JSON.stringify(identity));
      return identity ? 0 : 1;
    }
    console.error(USAGE);
    return 64;
  } finally {
    store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
