import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createIntakeModule, type IntakeModule } from '../../../composition-root.js';
import {
  IDENTITY_TYPES,
  type IdentityType,
  type ITokenSpecEntity,
  ROLES,
  type Role,
} from '../../../domain/entities/index.js';
import { assertTokenSpecCompatible } from '../../external-services/index.js';
import { openStore } from '../../repositories/sqlite/index.js';
import { parseFlags } from './cli-flags.utility.js';

const USAGE = `usage:
  token issue --id <id> --type <agent|human> --role <ingest|worker|human|reader> [--label <label>]
  token revoke <token>
  token whoami <token>`;

const ISSUE_FLAGS = ['id', 'type', 'role', 'label'] as const;

function isIdentityType(value: string): value is IdentityType {
  return (IDENTITY_TYPES as readonly string[]).includes(value);
}

function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

/**
 * Abre el store y ejecuta una acción contra el token manager.
 *
 * Sólo se llama una vez que la entrada del CLI ya está validada: un argumento
 * inválido no debe crear ni abrir el store.
 */
function withTokenManager<T>(run: (module: IntakeModule) => T): T {
  const storePath = process.env.PRODUCER_STORE ?? 'store/producer.sqlite';
  mkdirSync(dirname(storePath), { recursive: true });
  const store = openStore(storePath);
  try {
    return run(createIntakeModule({ store }));
  } finally {
    store.close();
  }
}

/** Punto de entrada del CLI `token` (`issue|revoke|whoami`). */
export function main(argv: string[]): number {
  const [command, ...rest] = argv;
  if (command === 'issue') {
    let flags: Record<string, string>;
    try {
      flags = parseFlags(rest, ISSUE_FLAGS);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      console.error(USAGE);
      return 64;
    }
    const { id, type, role, label } = flags;
    if (!id || !type || !role || !isIdentityType(type) || !isRole(role)) {
      console.error(USAGE);
      return 64;
    }
    const spec: ITokenSpecEntity = { id, type, role, ...(label ? { label } : {}) };
    try {
      assertTokenSpecCompatible(spec);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 1;
    }
    return withTokenManager((module) => {
      console.log(module.tokenManager.issueToken(spec));
      return 0;
    });
  }
  if (command === 'revoke') {
    const token = rest[0];
    if (!token) {
      console.error(USAGE);
      return 64;
    }
    return withTokenManager((module) => {
      module.tokenManager.revokeToken(token);
      console.log('revoked');
      return 0;
    });
  }
  if (command === 'whoami') {
    const token = rest[0];
    if (!token) {
      console.log(JSON.stringify(null));
      return 1;
    }
    return withTokenManager((module) => {
      const identity = module.tokenManager.authenticate(token);
      console.log(JSON.stringify(identity));
      return identity ? 0 : 1;
    });
  }
  console.error(USAGE);
  return 64;
}
