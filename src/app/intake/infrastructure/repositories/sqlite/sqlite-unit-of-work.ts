import type { IUnitOfWork } from '../../../application/ports/unit-of-work.interface.js';
import type { Store } from './store.js';

/** Unidad de trabajo sobre la conexión sqlite; soporta anidamiento como transacción externa. */
export class SqliteUnitOfWork implements IUnitOfWork {
  private readonly store: Store;
  private depth = 0;

  constructor(store: Store) {
    this.store = store;
  }

  public run<T>(work: () => T): T {
    // Una unidad anidada se suma a la transacción externa; sólo la raíz abre y cierra.
    if (this.depth > 0) return work();
    this.store.db.exec('begin');
    this.depth += 1;
    try {
      const result = work();
      this.store.db.exec('commit');
      return result;
    } catch (error) {
      this.store.db.exec('rollback');
      throw error;
    } finally {
      this.depth -= 1;
    }
  }
}
