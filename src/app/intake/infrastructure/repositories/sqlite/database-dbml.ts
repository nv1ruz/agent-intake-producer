import type { Store } from './store.js';

const HEADER = [
  '// Generado desde src/app/intake/infrastructure/repositories/sqlite/store.ts (SCHEMA).',
  '// No editar a mano: corré `npm run docs:dbml`.',
].join('\n');

interface IColumnRow {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

interface IForeignKeyRow {
  from: string;
  table: string;
  to: string;
}

interface IIndexListRow {
  name: string;
  unique: number;
  origin: string;
  partial: number;
}

function indexColumns(store: Store, indexName: string): string[] {
  return (
    store.db.prepare(`pragma index_info(${indexName})`).all() as unknown as Array<{
      name: string;
    }>
  ).map((column) => column.name);
}

/**
 * Modelo relacional en DBML derivado del esquema realmente aplicado al store.
 *
 * Los índices parciales y los triggers no tienen sintaxis propia en DBML: van
 * como `Note` de la tabla con su SQL real. Los `CHECK` también se documentan en
 * la nota, porque en SQLite son parte del modelo aunque no sean constraints
 * expresables en DBML.
 */
export function describeDatabaseDbml(store: Store): string {
  const tables = store.db
    .prepare(
      "select name, sql from sqlite_master where type = 'table' and name not like 'sqlite_%' order by rowid",
    )
    .all() as Array<{ name: string; sql: string }>;
  const triggers = store.db
    .prepare("select name, tbl_name from sqlite_master where type = 'trigger' order by name")
    .all() as Array<{ name: string; tbl_name: string }>;

  const lines: string[] = [HEADER, ''];
  const references: string[] = [];

  for (const table of tables) {
    const columns = store.db
      .prepare(`pragma table_info(${table.name})`)
      .all() as unknown as IColumnRow[];
    const foreignKeys = store.db
      .prepare(`pragma foreign_key_list(${table.name})`)
      .all() as unknown as IForeignKeyRow[];
    const indexes = store.db
      .prepare(`pragma index_list(${table.name})`)
      .all() as unknown as IIndexListRow[];
    const compositePk = columns.filter((column) => column.pk > 0).length > 1;

    lines.push(`Table ${table.name} {`);
    for (const column of columns) {
      const attrs: string[] = [];
      if (column.pk > 0 && !compositePk) attrs.push('pk');
      if (column.notnull) attrs.push('not null');
      if (column.dflt_value !== null) attrs.push(`default: ${column.dflt_value}`);
      const suffix = attrs.length > 0 ? ` [${attrs.join(', ')}]` : '';
      lines.push(`  ${column.name} ${column.type.toLowerCase()}${suffix}`);
    }

    const indexLines: string[] = [];
    const noteLines: string[] = [];
    if (compositePk) {
      const pkColumns = columns
        .filter((column) => column.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((column) => column.name);
      indexLines.push(`    (${pkColumns.join(', ')}) [pk]`);
    }
    for (const index of indexes) {
      if (index.origin === 'pk') continue;
      if (index.partial) {
        const row = store.db
          .prepare("select sql from sqlite_master where type = 'index' and name = ?")
          .get(index.name) as { sql: string };
        noteLines.push(`Índice parcial: ${row.sql}`);
        continue;
      }
      const flags: string[] = [];
      if (index.unique) flags.push('unique');
      if (index.origin !== 'u') flags.push(`name: '${index.name}'`);
      const suffix = flags.length > 0 ? ` [${flags.join(', ')}]` : '';
      indexLines.push(`    (${indexColumns(store, index.name).join(', ')})${suffix}`);
    }

    // Un CHECK puede contener paréntesis anidados (`IN (...)`): se captura ese nivel.
    const checks = [...table.sql.matchAll(/CHECK \(((?:[^()]|\([^()]*\))*)\)/g)].map((match) =>
      (match[1] ?? '').trim(),
    );
    if (checks.length > 0) noteLines.push(`CHECK: ${checks.join('; ')}`);
    const tableTriggers = triggers
      .filter((trigger) => trigger.tbl_name === table.name)
      .map((trigger) => trigger.name);
    if (tableTriggers.length > 0) noteLines.push(`Triggers: ${tableTriggers.join(', ')}`);

    if (indexLines.length > 0) {
      lines.push('', '  indexes {', ...indexLines, '  }');
    }
    if (noteLines.length > 0) {
      lines.push('', "  Note: '''", ...noteLines.map((line) => `    ${line}`), "  '''");
    }
    lines.push('}', '');

    for (const foreignKey of foreignKeys) {
      references.push(
        `Ref: ${table.name}.${foreignKey.from} > ${foreignKey.table}.${foreignKey.to}`,
      );
    }
  }

  if (references.length > 0) lines.push(...references, '');
  return lines.join('\n');
}
