import { pathToFileURL } from 'node:url';
import { describeToolSchemas } from '../mcp/tool-schema-descriptors.js';

/** Imprime el catálogo de tools y sus JSON Schemas para `docs/tools.schema.json`. */
export function main(): number {
  process.stdout.write(`${JSON.stringify(describeToolSchemas(), null, 2)}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main());
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
