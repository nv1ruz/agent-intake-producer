import { type AgentIntakeReceipt, validateAgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import {
  EProcessStatus,
  INTERNAL_ERROR_MESSAGE,
  type IProcessIssue,
  type IProcessResponse,
} from '../../../common/interfaces/index.js';
import type { IIdentityEntity } from '../domain/entities/index.js';
import type { ILogger } from '../domain/services/logger.interface.js';

/**
 * Respuesta INVALID con un único issue de negocio.
 * El `code` y el `message` viajan tal cual al envelope del adaptador MCP.
 */
export function invalidResponse<T>(code: string, message: string): IProcessResponse<T> {
  return {
    status: EProcessStatus.INVALID,
    message,
    issues: [{ code, message }],
  };
}

/** Respuesta INVALID con issues ya normalizados; usa el primer mensaje como resumen. */
export function invalidFromIssues<T>(
  issues: readonly IProcessIssue[],
  fallbackMessage: string,
): IProcessResponse<T> {
  return {
    status: EProcessStatus.INVALID,
    message: issues[0]?.message ?? fallbackMessage,
    issues: [...issues],
  };
}

/**
 * `null` si el rol puede invocar la tool; si no, INVALID con `auth.forbidden`.
 * El mensaje es parte del contrato observable de las tools.
 */
export function forbiddenForRole<T>(
  identity: IIdentityEntity,
  tool: string,
  allowedRoles: readonly string[],
): IProcessResponse<T> | null {
  if (allowedRoles.includes(identity.role)) return null;
  const message = `identity '${identity.id}' with role '${identity.role}' cannot call '${tool}'`;
  return invalidResponse<T>('auth.forbidden', message);
}

/**
 * Respuesta ERROR sin filtrar el detalle interno al cliente: el detalle va al
 * logger del caso de uso (puede contener rutas, SQL o mensajes del sistema).
 */
export function internalErrorResponse<T>(): IProcessResponse<T> {
  return {
    status: EProcessStatus.ERROR,
    message: INTERNAL_ERROR_MESSAGE,
  };
}

/** Deja el detalle del fallo en el log antes de responder un ERROR genérico. */
export function logUseCaseError(logger: ILogger, useCase: string, error: unknown): void {
  logger.event('error', 'use_case.failed', {
    use_case: useCase,
    message: error instanceof Error ? error.message : String(error),
  });
}

/** Mapea los issues del validador AIR a issues de proceso (mismo code y path). */
export function receiptValidationIssues(receipt: AgentIntakeReceipt): IProcessIssue[] {
  const result = validateAgentIntakeReceipt(receipt);
  if (result.ok) return [];
  return result.issues.map((issue) => ({
    code: issue.code,
    message: issue.message,
    path: issue.path,
  }));
}
