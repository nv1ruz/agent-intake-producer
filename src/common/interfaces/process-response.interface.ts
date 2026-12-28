/**
 * Estado de negocio de un caso de uso, sin acoplamiento a transporte.
 *
 * - `SUCCESS`: la operación terminó; `data` trae el resultado.
 * - `INVALID`: una regla de negocio rechazó el pedido; `issues` explica por qué.
 * - `ERROR`: falla de infraestructura; `message` es genérico a propósito y el
 *   detalle queda en el log.
 */
export const EProcessStatus = {
  SUCCESS: 'success',
  INVALID: 'invalid',
  ERROR: 'error',
} as const;

/** Unión de los valores posibles de estado de proceso. */
export type EProcessStatus = (typeof EProcessStatus)[keyof typeof EProcessStatus];

/**
 * Mensaje genérico de `ERROR` en la frontera.
 *
 * El detalle (rutas, SQL, mensajes del sistema) va al log, nunca al cliente:
 * este literal es el único texto que el consumidor puede observar.
 */
export const INTERNAL_ERROR_MESSAGE = 'Internal error while processing the request';

/** Rechazo con `code` estable para clientes y `path` JSON Pointer opcional. */
export interface IProcessIssue {
  code: string;
  message: string;
  path?: string;
}

/** Respuesta uniforme de todo caso de uso: el flujo de negocio nunca lanza. */
export interface IProcessResponse<T = unknown> {
  status: EProcessStatus;
  message: string;
  data?: T;
  issues?: IProcessIssue[];
}
