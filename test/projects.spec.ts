import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadProjectsConfig } from '../src/projects/config.js';
import { openStore } from '../src/store/db.js';

function tempStore() {
  return openStore(join(mkdtempSync(join(tmpdir(), 'producer-projects-')), 'store.sqlite'));
}

describe('projects config', () => {
  it('loads the object form and upserts on repeat', () => {
    const store = tempStore();
    loadProjectsConfig(store, {
      projects: [{ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'main' }],
    });
    loadProjectsConfig(store, [{ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'develop' }]);

    const rows = store.db.prepare('select id, repo, branch from projects').all();
    expect(rows).toEqual([{ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'develop' }]);
    store.close();
  });

  it('fails fast on an invalid config', () => {
    const store = tempStore();
    expect(() => loadProjectsConfig(store, { projects: [{ id: 'x' }] })).toThrow(
      /invalid projects/,
    );
    store.close();
  });
});
