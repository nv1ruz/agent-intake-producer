import type { Role } from '../domain/entities/index.js';

/**
 * Política de autorización por tool: la única fuente de verdad de qué rol
 * puede invocar cada capacidad de la aplicación.
 *
 * El adaptador MCP la consume para filtrar la visibilidad de la sesión y para
 * la guarda del envelope; cada caso de uso re-verifica contra la misma tabla
 * (`TOOL_ROLES[tool]`). Dos tablas separadas derivarían en visibilidad y
 * permiso inconsistentes.
 */
export const TOOL_ROLES = {
  feed_ingest: ['ingest'],
  unit_take: ['worker'],
  unit_submit: ['worker'],
  candidate_list: ['human', 'reader'],
  candidate_decide: ['human'],
  receipt_get: ['human', 'reader'],
  status: ['human', 'reader'],
} as const satisfies Record<string, readonly Role[]>;

/** Nombre de tool como unión literal de `TOOL_ROLES`. */
export type ToolName = keyof typeof TOOL_ROLES;

const TOOL_NAMES = Object.keys(TOOL_ROLES) as ToolName[];

/** Tools que ve una sesión MCP con el rol dado. */
export function visibleTools(role: Role): ToolName[] {
  return TOOL_NAMES.filter((tool) => (TOOL_ROLES[tool] as readonly Role[]).includes(role));
}

/** Guarda de tipo: ¿el rol puede invocar la tool? */
export function canUse(role: Role, tool: string): tool is ToolName {
  if (!TOOL_NAMES.includes(tool as ToolName)) return false;
  return (TOOL_ROLES[tool as ToolName] as readonly Role[]).includes(role);
}
