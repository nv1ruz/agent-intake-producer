import type { Identity } from '../auth.js';
import { canUse, type ToolName } from './catalog.js';

export interface Issue {
  code: string;
  message: string;
  path?: string;
}

export type Failure = { ok: false; issues: Issue[] };
export type Envelope<T extends object> = ({ ok: true } & T) | Failure;

export function ok<T extends object>(data: T): { ok: true } & T {
  return { ...data, ok: true };
}

export function fail(issue: Issue | Issue[]): Failure {
  return { ok: false, issues: Array.isArray(issue) ? issue : [issue] };
}

export async function runTool<T extends object>(
  identity: Identity,
  tool: ToolName,
  handler: () => Promise<Envelope<T>> | Envelope<T>,
): Promise<Envelope<T>> {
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
