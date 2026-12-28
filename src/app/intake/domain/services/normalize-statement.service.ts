import type { AgentIntakeExternalReference } from '@nv1ruz/agent-intake-receipt';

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

  public sourceKey(ref: AgentIntakeExternalReference): string {
    return JSON.stringify([ref.system, ref.type, ref.id]);
  }
}
