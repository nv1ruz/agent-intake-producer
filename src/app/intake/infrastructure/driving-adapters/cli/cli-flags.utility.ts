/** Parsea un par `--clave valor` por iteración; falla si la clave no empieza con `--` o falta el valor. */
export function parseFlags(args: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith('--') || value === undefined) {
      throw new Error(`invalid argument: ${key ?? ''}`);
    }
    flags[key.slice(2)] = value;
  }
  return flags;
}
