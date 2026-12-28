import type { IProjectEntity } from '../../../domain/entities/index.js';
import type { IProjectRepository } from '../../../domain/repositories/index.js';
import type { Store } from './store.js';

/** Repositorio sqlite del registro de proyectos. */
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
