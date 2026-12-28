import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TOOL_ROLES } from '../src/app/intake/application/index.js';
import { describeToolSchemas } from '../src/app/intake/infrastructure/driving-adapters/mcp/tool-schema-descriptors.js';
import {
  describeDatabaseDbml,
  openStore,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function markdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'store' || entry === '.git') {
        continue;
      }
      out.push(...markdownFiles(full));
    } else if (entry.endsWith('.md')) {
      out.push(full);
    }
  }
  return out;
}

describe('documentation', () => {
  it('keeps docs/tools.schema.json in sync with the tool schemas', () => {
    const onDisk = JSON.parse(readFileSync(join(ROOT, 'docs/tools.schema.json'), 'utf8'));
    expect(onDisk).toEqual(describeToolSchemas());
  });

  it('links every tool and its role from the reference', () => {
    const reference = readFileSync(join(ROOT, 'docs/REFERENCE.md'), 'utf8');
    for (const tool of Object.keys(TOOL_ROLES)) {
      expect(reference).toContain(`## ${tool}`);
    }
    for (const [tool, roles] of Object.entries(TOOL_ROLES)) {
      for (const role of roles) {
        expect(reference, `${tool} role ${role}`).toContain(role);
      }
    }
  });

  it('keeps docs/database-schema.dbml in sync with the sqlite schema', () => {
    const store = openStore(':memory:');
    try {
      const onDisk = readFileSync(join(ROOT, 'docs/database-schema.dbml'), 'utf8');
      expect(onDisk).toBe(describeDatabaseDbml(store));
    } finally {
      store.close();
    }
  });

  it('resolves every relative markdown link', () => {
    const files = [join(ROOT, 'README.md'), ...markdownFiles(join(ROOT, 'docs'))];
    const broken: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const links = text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g);
      for (const match of links) {
        const target = match[1];
        if (!target || /^(https?:|mailto:|#)/.test(target)) continue;
        const withoutAnchor = target.split('#')[0];
        if (!withoutAnchor) continue;
        const resolved = resolve(dirname(file), withoutAnchor);
        try {
          statSync(resolved);
        } catch {
          broken.push(`${file} -> ${target}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it('routes every documentation role from the entry point', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    for (const doc of [
      'docs/DESIGN.md',
      'docs/ARCHITECTURE.md',
      'docs/INTEGRATION.md',
      'docs/REFERENCE.md',
      'docs/DEVELOPMENT.md',
      'docs/VERIFICATION.md',
      'docs/DEPLOY.md',
      'docs/playbooks/README.md',
      'docs/SECURITY.md',
    ]) {
      expect(readme).toContain(`(${doc})`);
    }
  });
});
