export type LogLevel = 'info' | 'warn' | 'error';

export interface ILogger {
  event(level: LogLevel, event: string, fields?: Record<string, unknown>): void;
}
