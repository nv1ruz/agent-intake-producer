import type { AgentIntakeExternalReference } from '@nv1ruz/agent-intake-receipt';

/** Resultado de verificar una ref contra un repo; `null` si la ref no es verificable. */
export interface IFindingRefCheck {
  passed: boolean;
  version: string;
  method: string;
}

/**
 * Verifica refs de `investigation.findings` (sólo `system: git`) de forma
 * read-only. Un check `passed` habilita `grounded`; uno `failed` deja la
 * evidencia pero no sube el nivel.
 */
export interface IRefChecker {
  check(
    repo: string | null,
    branch: string | null,
    ref: AgentIntakeExternalReference,
  ): IFindingRefCheck | null;
}
