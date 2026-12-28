import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { AgentIntakeExternalReference } from '@nv1ruz/agent-intake-receipt';
import type { IFindingRefCheck, IRefChecker } from '../../domain/services/ref-checker.interface.js';

const COMMIT_SHA = /^[0-9a-f]{7,64}$/i;

function git(repo: string, args: string[]): { ok: boolean; stdout: string } {
  const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  return { ok: result.status === 0, stdout: result.stdout ?? '' };
}

export class GitRefChecker implements IRefChecker {
  /**
   * Checks that a finding ref exists in a git repository, read-only.
   * Without `ref.version` the branch head is used. Returns null when the ref
   * cannot be checked (no repo configured, non-git ref, unknown branch).
   */
  public check(
    repo: string | null,
    branch: string | null,
    ref: AgentIntakeExternalReference,
  ): IFindingRefCheck | null {
    if (!repo || !existsSync(repo)) return null;
    if (ref.system !== 'git') return null;

    let version = ref.version;
    if (!version) {
      if (!branch) return null;
      const head = git(repo, ['rev-parse', '--verify', '--end-of-options', `${branch}^{commit}`]);
      if (!head.ok) return null;
      version = head.stdout.trim();
    } else if (!COMMIT_SHA.test(version)) {
      return {
        passed: false,
        version,
        method: `version ${version} is not a commit sha`,
      };
    }

    const objectSpec = `${version}:${ref.id}`;
    const result = git(repo, ['cat-file', '-e', '--', objectSpec]);
    return {
      passed: result.ok,
      version,
      method: `git cat-file -e ${objectSpec}`,
    };
  }
}
