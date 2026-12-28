import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { IProjectEntity } from '../../domain/entities/index.js';
import type { IProjectRepository } from '../../domain/repositories/index.js';

const ProjectEntrySchema = z.strictObject({
  id: z.string().min(1).max(512).regex(/\S/),
  repo: z.string().min(1).max(4096),
  branch: z.string().min(1).max(512).regex(/\S/),
});

const ProjectsFileSchema = z.union([
  z.array(ProjectEntrySchema).max(1000),
  z.strictObject({ projects: z.array(ProjectEntrySchema).max(1000) }),
]);

/** Valida el JSON de proyectos (array o `{projects}`) y hace upsert; falla rápido. */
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

/** Lee y aplica el archivo de proyectos configurado. */
export function loadProjectsFile(repository: IProjectRepository, path: string): IProjectEntity[] {
  return loadProjectsConfig(repository, JSON.parse(readFileSync(path, 'utf8')));
}
