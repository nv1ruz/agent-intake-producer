import type { IWriteLock } from './ports/index.js';

/**
 * Cola FIFO de escrituras en un solo proceso.
 *
 * El store es un sqlite de un escritor y los handlers son async (hashing,
 * firma): sin esta cola una secuencia `check → componer → insertar` puede
 * intercalarse con otra y duplicar candidatos o decisiones.
 *
 * Serializa lo que corre en este proceso; otro escritor contra el mismo store
 * queda fuera. La instancia única se cablea en el composition root.
 */
export class SerialWriteLock implements IWriteLock {
  private tail: Promise<unknown> = Promise.resolve();

  public run<T>(work: () => T | Promise<T>): Promise<T> {
    const execution = this.tail.then(work, work);
    this.tail = execution.then(
      () => undefined,
      () => undefined,
    );
    return execution;
  }
}
