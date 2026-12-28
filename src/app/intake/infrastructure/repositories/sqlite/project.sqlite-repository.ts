import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { IProjectEntity } from '../../../domain/entities/index.js';
import type { IProjectRepository } from '../../../domain/repositories/index.js';
import type { Store } from './store.js';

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

export class ProjectSqliteRepository implements IProjectRepository {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  public upsert(project: IProjectEntity, nowIso = new Date().toISOString()): void {
    this.store.db
      .prepare(
        'insert into projects (id, repo, branch, created_at) values (?, ?, ?, ?) on conflict(id) do update set repo = excluded.repo, branch = excluded.branch',
      )
      .run(project.id, project.repo, project.branch, nowIso);
  }

  public findById(projectId: string): IProjectEntity | null {
    const row = this.store.db
      .prepare('select id, repo, branch from projects where id = ?')
      .get(projectId) as IProjectEntity | undefined;
    return row ?? null;
  }
}

export function loadProjectsConfig(repository: IProjectRepository, raw: unknown): IProjectEntity[] {
  const parsed = ProjectsFileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `invalid projects config: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  const projects = Array.isArray(parsed.data) ? parsed.data : parsed.data.projects;
  const now = new Date().toISOString();
  for (const project of projects) {
    repository.upsert({ id: project.id, repo: project.repo, branch: project.branch }, now);
  }
  return projects.map((project) => ({
    id: project.id,
    repo: project.repo,
    branch: project.branch,
  }));
}

export function loadProjectsFile(repository: IProjectRepository, path: string): IProjectEntity[] {
  return loadProjectsConfig(repository, JSON.parse(readFileSync(path, 'utf8')));
}
