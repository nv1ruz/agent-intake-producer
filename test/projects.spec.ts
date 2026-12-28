import { describe, expect, it } from 'vitest';
import {
  loadProjectsConfig,
  ProjectConfigRepository,
} from '../src/app/intake/infrastructure/config/index.js';

describe('projects config', () => {
  it('loads the object form and upserts on repeat', () => {
    const repository = new ProjectConfigRepository();
    loadProjectsConfig(repository, {
      projects: [{ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'main' }],
    });
    loadProjectsConfig(repository, [{ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'develop' }]);

    expect(repository.findById('nv1-ai')).toEqual({
      id: 'nv1-ai',
      repo: '/repos/nv1-ai',
      branch: 'develop',
    });
  });

  it('fails fast on an invalid config and keeps the registry untouched', () => {
    const repository = new ProjectConfigRepository();
    loadProjectsConfig(repository, [{ id: 'nv1-ai', repo: '/repos/nv1-ai', branch: 'main' }]);

    expect(() =>
      loadProjectsConfig(repository, { projects: [{ id: 'nv1-ai', repo: '/repos/other' }] }),
    ).toThrow(/invalid projects/);
    expect(repository.findById('nv1-ai')).toMatchObject({ repo: '/repos/nv1-ai' });
  });

  it('returns null for an unregistered project', () => {
    const repository = new ProjectConfigRepository();
    expect(repository.findById('unknown')).toBeNull();
  });
});
