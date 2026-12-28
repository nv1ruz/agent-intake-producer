import { createHash, randomBytes } from 'node:crypto';
import type { IIdentityEntity, ITokenSpecEntity } from '../../domain/entities/index.js';
import type { ITokenRepository } from '../../domain/repositories/index.js';

function hashToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

/**
 * Valida que la especificación de token sea emitible.
 *
 * Lanza si el tipo o el rol no forman una combinación válida: las identidades
 * `service` son internas y el rol `human` exige identidad `human`.
 */
export function assertTokenSpecCompatible(spec: ITokenSpecEntity): void {
  if (spec.type === 'service') {
    throw new Error('service identities are internal; no client token is issued for them');
  }
  if ((spec.type === 'human') !== (spec.role === 'human')) {
    throw new Error('the human role is reserved for human identities');
  }
}

/**
 * Emite, valida y revoca tokens bearer del MCP.
 *
 * Sólo se persiste el hash SHA-256 del token (el valor crudo se muestra una
 * vez). El rol `human` exige identidad `human`; las identidades `service` son
 * internas y no reciben token de cliente.
 */
export class TokenManagerService {
  private readonly tokenRepository: ITokenRepository;

  constructor(tokenRepository: ITokenRepository) {
    this.tokenRepository = tokenRepository;
  }

  public issueToken(spec: ITokenSpecEntity): string {
    assertTokenSpecCompatible(spec);
    const raw = randomBytes(32).toString('base64url');
    this.tokenRepository.save({
      tokenHash: hashToken(raw),
      identityId: spec.id,
      identityType: spec.type,
      role: spec.role,
      label: spec.label ?? null,
      createdAt: new Date().toISOString(),
    });
    return raw;
  }

  public authenticate(raw: string): IIdentityEntity | null {
    return this.tokenRepository.findActiveByHash(hashToken(raw));
  }

  public revokeToken(raw: string): void {
    this.tokenRepository.revokeByHash(hashToken(raw), new Date().toISOString());
  }
}
