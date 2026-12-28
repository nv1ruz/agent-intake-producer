import type { AgentIntakeExternalReference } from '@nv1ruz/agent-intake-receipt';

/**
 * Identidad de candidato y de evidencia a partir de texto libre.
 *
 * Dos afirmaciones son la misma si coinciden tras normalizar (sin acentos,
 * minúsculas, alfanumérico separado por espacios).
 */
export class NormalizeStatementService {
  public normalizeStatement(statement: string): string {
    const normalized = statement
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    return normalized.length > 0 ? normalized : statement.trim().toLowerCase();
  }

  /**
   * Clave de una fuente de evidencia. Se persiste como JSON array y no con un
   * separador embebido: SQLite trunca los TEXT en el byte NUL.
   */
  public sourceKey(ref: AgentIntakeExternalReference): string {
    return JSON.stringify([ref.system, ref.type, ref.id]);
  }
}
