import type { IProjectEntity } from '../entities/index.js';

export interface IProjectRepository {
  upsert(project: IProjectEntity, nowIso?: string): void;
  findById(projectId: string): IProjectEntity | null;
}
