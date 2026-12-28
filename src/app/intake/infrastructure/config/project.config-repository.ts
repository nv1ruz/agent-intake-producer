import type { IProjectEntity } from '../../domain/entities/index.js';
import type { IProjectRepository } from '../../domain/repositories/index.js';

/**
 * Registro en memoria de los proyectos investigables.
 *
 * La fuente de verdad es el archivo de config del operador: se puebla al
 * arrancar y no sobrevive al proceso. La config no es persistencia.
 */
export class ProjectConfigRepository implements IProjectRepository {
  private readonly projects = new Map<string, IProjectEntity>();

  public upsert(project: IProjectEntity): void {
    this.projects.set(project.id, { ...project });
  }

  public findById(projectId: string): IProjectEntity | null {
    return this.projects.get(projectId) ?? null;
  }
}
