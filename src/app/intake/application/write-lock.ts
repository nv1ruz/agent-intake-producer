let tail: Promise<unknown> = Promise.resolve();

/**
 * Serializes write paths inside the single server process. The store is one
 * sqlite file with one writer; handlers are async (hashing/signing), so
 * check-then-insert sequences need an execution lock to stay atomic.
 */
export function withWriteLock<T>(fn: () => T | Promise<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
