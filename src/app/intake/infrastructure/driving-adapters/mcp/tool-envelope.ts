import type { z } from 'zod';
import {
  EProcessStatus,
  type IProcessIssue,
  type IProcessResponse,
} from '../../../../../common/interfaces/index.js';
import type { IIdentityEntity } from '../../../domain/entities/index.js';
import { canUse, type ToolName } from './tool-catalog.js';
import type { IToolEnvelope, IToolFailure } from './tool-definition.interface.js';

/** Traduce issues de zod a issues de proceso (`input.invalid` con path). */
export function inputIssues(error: z.ZodError): IProcessIssue[] {
  return error.issues.map((issue) => ({
    code: 'input.invalid',
    message: issue.message,
    path: `/${issue.path.map(String).join('/')}`,
  }));
}

/** Envuelve datos en un envelope exitoso `{ok:true,...}`. */
export function ok<T extends object>(data: T): { ok: true } & T {
  return { ...data, ok: true };
}

/** Envuelve uno o más issues en un envelope de rechazo. */
export function fail(issue: IProcessIssue | IProcessIssue[]): IToolFailure {
  return { ok: false, issues: Array.isArray(issue) ? issue : [issue] };
}

/** Mapea `IProcessResponse` al envelope que consume el cliente: `{ok}` o `{ok:false, issues}`. */
export function toEnvelope<T extends object>(response: IProcessResponse<T>): IToolEnvelope<T> {
  if (response.status === EProcessStatus.SUCCESS) {
    return ok((response.data ?? {}) as T);
  }
  const issues: IProcessIssue[] =
    response.issues && response.issues.length > 0
      ? response.issues
      : [
          {
            code: response.status === EProcessStatus.ERROR ? 'internal' : 'invalid',
            message: response.message,
          },
        ];
  return fail(issues);
}

/** Aplica el filtro de rol y convierte una excepción inesperada en `internal`. */
export async function runTool<T extends object>(
  identity: IIdentityEntity,
  tool: ToolName,
  handler: () => Promise<IToolEnvelope<T>> | IToolEnvelope<T>,
): Promise<IToolEnvelope<T>> {
  if (!canUse(identity.role, tool)) {
    return fail({
      code: 'auth.forbidden',
      message: `identity '${identity.id}' with role '${identity.role}' cannot call '${tool}'`,
    });
  }
  try {
    return await handler();
  } catch (error) {
    return fail({
      code: 'internal',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
