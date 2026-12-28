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
}
