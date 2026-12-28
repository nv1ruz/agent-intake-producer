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
