/**
 * Serializa operaciones de escritura que no pueden intercalarse.
 *
 * `run` encola `work` detrás de las ejecuciones previas (resueltas o
 * fallidas) y resuelve con su resultado.
 */
export interface IWriteLock {
  run<T>(work: () => T | Promise<T>): Promise<T>;
}
