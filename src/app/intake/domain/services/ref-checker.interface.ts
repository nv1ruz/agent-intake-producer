import type { AgentIntakeExternalReference } from '@nv1ruz/agent-intake-receipt';

export interface IFindingRefCheck {
  passed: boolean;
  version: string;
  method: string;
}

export interface IRefChecker {
  check(
    repo: string | null,
    branch: string | null,
    ref: AgentIntakeExternalReference,
  ): IFindingRefCheck | null;
}
