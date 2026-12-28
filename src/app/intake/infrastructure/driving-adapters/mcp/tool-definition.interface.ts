import type { z } from 'zod';
import type { IProcessIssue } from '../../../../../common/interfaces/index.js';
import type { IIdentityEntity } from '../../../domain/entities/index.js';

/** Sufijo de descripción que documenta el envelope uniforme de las tools. */
export const ENVELOPE_NOTE = 'Returns a JSON envelope: {ok:true, ...} or {ok:false, issues:[...]}.';

/** Envelope de rechazo con issues estructurados. */
export type IToolFailure = { ok: false; issues: IProcessIssue[] };
/** Envelope uniforme que consume el cliente MCP. */
export type IToolEnvelope<T extends object = object> = ({ ok: true } & T) | IToolFailure;

/** Contrato de una tool MCP: descripción, schema de entrada e invocación. */
export interface IToolDefinition {
  description: string;
  inputShape: Record<string, z.ZodType>;
  invoke: (identity: IIdentityEntity, input: unknown) => Promise<IToolEnvelope<object>>;
}
