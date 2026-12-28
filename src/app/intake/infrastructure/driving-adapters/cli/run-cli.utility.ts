/**
 * Ejecuta un entrypoint CLI: traduce el código de retorno a `process.exit` y
 * cualquier excepción a un mensaje en stderr con exit 1.
 */
export function runCli(main: () => number): never {
  try {
    process.exit(main());
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
