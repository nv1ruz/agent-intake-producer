/** Roles de cliente del MCP y sus tools. */
export const ROLES = ['ingest', 'worker', 'human', 'reader'] as const;
export type Role = (typeof ROLES)[number];
/** Tipos de identidad; `service` es interna y no recibe token. */
export const IDENTITY_TYPES = ['agent', 'human', 'service'] as const;
export type IdentityType = (typeof IDENTITY_TYPES)[number];

/** Identidad autenticada que viaja en el payload de cada caso de uso. */
export interface IIdentityEntity {
  id: string;
  type: IdentityType;
  role: Role;
}

/** Especificación del operador para emitir un token. */
export interface ITokenSpecEntity {
  id: string;
  type: IdentityType;
  role: Role;
  label?: string;
}

/** Fila de token persistida: sólo hash, identidad, rol y revocación. */
export interface ITokenRecordEntity {
  tokenHash: string;
  identityId: string;
  identityType: IdentityType;
  role: Role;
  label: string | null;
  createdAt: string;
}
