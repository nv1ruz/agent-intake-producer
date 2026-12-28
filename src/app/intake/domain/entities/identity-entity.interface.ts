/** Roles de cliente del MCP y sus tools. */
export type Role = 'ingest' | 'worker' | 'human' | 'reader';
/** Tipos de identidad; `service` es interna y no recibe token. */
export type IdentityType = 'agent' | 'human' | 'service';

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
