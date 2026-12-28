let tail: Promise<unknown> = Promise.resolve();

/**
 * Serializa los caminos de escritura dentro del proceso servidor.
 *
 * El store es un sqlite de un escritor y los handlers son async (hashing,
 * firma): sin este lock una secuencia `check → componer → insertar` puede
 * intercalarse con otra y duplicar candidatos o decisiones.
 *
 * La cola es estado de módulo, no un puerto inyectable: serializa un solo
 * proceso (el servidor MCP); otro escritor contra el mismo store queda fuera.
 */

export function withWriteLock<T>(fn: () => T | Promise<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
