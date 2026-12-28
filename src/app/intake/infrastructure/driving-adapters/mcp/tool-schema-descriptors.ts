import { z } from 'zod';
import type { ToolName } from '../../../application/index.js';
import { TOOL_SPECS } from './tool-registry.js';

/** Descriptor exportable de una tool: nombre, descripción y JSON Schema. */
export interface IToolSchemaDescriptor {
  name: ToolName;
  description: string;
  input_schema: Record<string, unknown>;
}

/**
 * Catálogo derivado de las tools MCP: nombre, descripción y JSON Schema del
 * input. Lo consume `docs/tools.schema.json` (generado) y el test de drift.
 */
export function describeToolSchemas(): IToolSchemaDescriptor[] {
  return (Object.entries(TOOL_SPECS) as Array<[ToolName, (typeof TOOL_SPECS)[ToolName]]>).map(
    ([name, spec]) => ({
      name,
      description: spec.description,
      input_schema: z.toJSONSchema(spec.schema, { target: 'draft-2020-12' }) as Record<
        string,
        unknown
      >,
    }),
  );
}
