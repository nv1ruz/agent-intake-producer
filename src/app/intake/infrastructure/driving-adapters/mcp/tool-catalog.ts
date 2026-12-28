import type { Role } from '../../../domain/entities/index.js';

export const TOOL_ROLES = {
  feed_ingest: ['ingest'],
  unit_take: ['worker'],
  unit_submit: ['worker'],
  candidate_list: ['human', 'reader'],
  candidate_decide: ['human'],
  receipt_get: ['human', 'reader'],
  status: ['human', 'reader'],
} as const satisfies Record<string, readonly Role[]>;

export type ToolName = keyof typeof TOOL_ROLES;

const TOOL_NAMES = Object.keys(TOOL_ROLES) as ToolName[];

export function visibleTools(role: Role): ToolName[] {
  return TOOL_NAMES.filter((tool) => (TOOL_ROLES[tool] as readonly Role[]).includes(role));
}

export function canUse(role: Role, tool: string): tool is ToolName {
  if (!TOOL_NAMES.includes(tool as ToolName)) return false;
  return (TOOL_ROLES[tool as ToolName] as readonly Role[]).includes(role);
}
