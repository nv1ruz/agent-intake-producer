import { describeToolSchemas } from '../mcp/tool-schema-descriptors.js';

/** Imprime el catálogo de tools y sus JSON Schemas para `docs/tools.schema.json`. */
export function main(): number {
  process.stdout.write(`${JSON.stringify(describeToolSchemas(), null, 2)}\n`);
  return 0;
}
