import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { Store } from '../store/db.js';

const ProjectsFileSchema = z.union([
  z.array(
    z.looseObject({ id: z.string().min(1), repo: z.string().min(1), branch: z.string().min(1) }),
  ),
  z.looseObject({
    projects: z.array(
      z.looseObject({ id: z.string().min(1), repo: z.string().min(1), branch: z.string().min(1) }),
    ),
  }),
]);

export interface ProjectConfig {
  id: string;
  repo: string;
  branch: string;
}

export function upsertProject(
  store: Store,
  project: ProjectConfig,
  nowIso = new Date().toISOString(),
): void {
  store.db
    .prepare(
      'insert into projects (id, repo, branch, created_at) values (?, ?, ?, ?) on conflict(id) do update set repo = excluded.repo, branch = excluded.branch',
    )
    .run(project.id, project.repo, project.branch, nowIso);
}

export function loadProjectsConfig(store: Store, raw: unknown): ProjectConfig[] {
  const parsed = ProjectsFileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `invalid projects config: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  const projects = Array.isArray(parsed.data) ? parsed.data : parsed.data.projects;
  const now = new Date().toISOString();
  for (const project of projects) {
    upsertProject(store, { id: project.id, repo: project.repo, branch: project.branch }, now);
  }
  return projects.map((project) => ({
    id: project.id,
    repo: project.repo,
    branch: project.branch,
  }));
}

export function loadProjectsFile(store: Store, path: string): ProjectConfig[] {
  return loadProjectsConfig(store, JSON.parse(readFileSync(path, 'utf8')));
}
