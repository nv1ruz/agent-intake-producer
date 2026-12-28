import type { IProjectEntity } from '../entities/index.js';

/** Registro de proyectos investigables (config del operador). */
export interface IProjectRepository {
  upsert(project: IProjectEntity, nowIso?: string): void;
  findById(projectId: string): IProjectEntity | null;
}
