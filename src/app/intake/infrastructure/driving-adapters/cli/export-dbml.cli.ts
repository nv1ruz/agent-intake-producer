import { pathToFileURL } from 'node:url';
import { describeDatabaseDbml, openStore } from '../../repositories/sqlite/index.js';

/** Imprime el modelo relacional en DBML para `docs/database-schema.dbml`. */
export function main(): number {
  const store = openStore(':memory:');
  try {
    process.stdout.write(describeDatabaseDbml(store));
    return 0;
  } finally {
    store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main());
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
