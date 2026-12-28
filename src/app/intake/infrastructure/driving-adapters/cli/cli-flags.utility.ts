/**
 * Parsea un par `--clave valor` por iteración.
 *
 * Falla si la clave no empieza con `--`, falta el valor, la clave se repite o
 * no está en `allowed` cuando se indica la lista de flags aceptados.
 */
export function parseFlags(args: string[], allowed?: readonly string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith('--') || value === undefined) {
      throw new Error(`invalid argument: ${key ?? ''}`);
    }
    const name = key.slice(2);
    if (allowed && !allowed.includes(name)) {
      throw new Error(`unknown flag: --${name}`);
    }
    if (name in flags) {
      throw new Error(`duplicated flag: --${name}`);
    }
    flags[name] = value;
  }
  return flags;
}
