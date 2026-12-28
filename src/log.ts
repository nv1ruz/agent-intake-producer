import { redactValue } from './redact.js';

export type LogLevel = 'info' | 'warn' | 'error';
export type LogSink = (line: string) => void;

let sink: LogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

export function setLogSink(next: LogSink): void {
  sink = next;
}

export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const entry = redactValue({ ts: new Date().toISOString(), level, event, ...fields });
  sink(JSON.stringify(entry));
}
