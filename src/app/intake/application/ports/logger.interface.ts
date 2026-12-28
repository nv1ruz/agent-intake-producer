/** Niveles de los eventos de log. */
export type LogLevel = 'info' | 'warn' | 'error';

/** Puerto de log de eventos; la implementación redacta secretos. */
export interface ILogger {
  event(level: LogLevel, event: string, fields?: Record<string, unknown>): void;
}
