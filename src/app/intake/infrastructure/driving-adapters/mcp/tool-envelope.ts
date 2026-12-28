import type { z } from 'zod';
import {
  EProcessStatus,
  INTERNAL_ERROR_MESSAGE,
  type IProcessIssue,
  type IProcessResponse,
} from '../../../../../common/interfaces/index.js';
import { canUse, type ToolName } from '../../../application/index.js';
import type { IIdentityEntity } from '../../../domain/entities/index.js';
import type { ILogger } from '../../../domain/services/index.js';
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

/**
 * Aplica el filtro de rol y convierte una excepción inesperada en `internal`.
 *
 * La excepción sólo va al log: el cliente recibe el mensaje genérico, porque el
 * detalle puede traer rutas, SQL o mensajes del sistema.
 */
export async function runTool<T extends object>(
  identity: IIdentityEntity,
  tool: ToolName,
  handler: () => Promise<IToolEnvelope<T>> | IToolEnvelope<T>,
  logger: ILogger,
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
    logger.event('error', 'tool.failed', {
      tool,
      actor: identity.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return fail({
      code: 'internal',
      message: INTERNAL_ERROR_MESSAGE,
    });
  }
}
