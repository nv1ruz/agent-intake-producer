import type { ILogger, LogLevel } from '../../application/ports/logger.interface.js';

/** Destino de líneas JSON de log; los tests lo reemplazan. */
export type LogSink = (line: string) => void;

const secrets = new Set<string>();

const SENSITIVE_KEY =
  /(private|secret|signing|passphrase|password|token|authorization|api[_-]?key|credential)/i;

let sink: LogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

/** Reemplaza el sink de salida; los tests lo usan para capturar líneas. */
export function setLogSink(next: LogSink): void {
  sink = next;
}

/**
 * Registra un valor secreto (y cada línea no trivial) para redactarlo en logs.
 * Lo usa el loader de la clave de firma antes de que cualquier evento la toque.
 */
export function registerSecret(value: string): void {
  if (value.length < 8) return;
  secrets.add(value);
  for (const line of value.split(/\r?\n/)) {
    if (line.length >= 8) secrets.add(line);
  }
}

/** Reemplaza por `[REDACTED]` cualquier secreto registrado presente en el texto. */
export function redactText(text: string): string {
  let output = text;
  for (const secret of secrets) {
    if (output.includes(secret)) {
      output = output.split(secret).join('[REDACTED]');
    }
  }
  return output;
}

/** Redacta recursivamente un valor: campos sensibles por nombre y secretos por contenido. */
export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));

  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    output[key] =
      SENSITIVE_KEY.test(key) && item !== null && item !== undefined
        ? '[REDACTED]'
        : redactValue(item, depth + 1);
  }
  return output;
}

/** Escribe un evento JSON-line redactado en el sink activo. */
export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const entry = redactValue({ ts: new Date().toISOString(), level, event, ...fields });
  sink(JSON.stringify(entry));
}

/**
 * Logger JSON-lines redactante: oculta campos sensibles por nombre y valores
 * secretos registrados en cualquier posición del payload.
 */
export class JsonLoggerService implements ILogger {
  public event(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
    logEvent(level, event, fields);
  }
}
