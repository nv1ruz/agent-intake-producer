export type Role = 'ingest' | 'worker' | 'human' | 'reader';
export type IdentityType = 'agent' | 'human' | 'service';

export interface IIdentityEntity {
  id: string;
  type: IdentityType;
  role: Role;
}

export interface ITokenSpecEntity {
  id: string;
  type: IdentityType;
  role: Role;
  label?: string;
}

export interface ITokenRecordEntity {
  tokenHash: string;
  identityId: string;
  identityType: IdentityType;
  role: Role;
  label: string | null;
  createdAt: string;
}
