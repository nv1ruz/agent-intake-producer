import type { z } from 'zod';
import type { IIdentityEntity } from '../../../domain/entities/index.js';

export const ENVELOPE_NOTE = 'Returns a JSON envelope: {ok:true, ...} or {ok:false, issues:[...]}.';

export interface IToolIssue {
  code: string;
  message: string;
  path?: string;
}

export type IToolFailure = { ok: false; issues: IToolIssue[] };
export type IToolEnvelope<T extends object = object> = ({ ok: true } & T) | IToolFailure;

export interface IToolDefinition {
  description: string;
  inputShape: Record<string, z.ZodType>;
  invoke: (identity: IIdentityEntity, input: unknown) => Promise<IToolEnvelope<object>>;
}
