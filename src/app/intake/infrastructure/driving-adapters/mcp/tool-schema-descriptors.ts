import { z } from 'zod';
import type { ToolName } from './tool-catalog.js';
import {
  CANDIDATE_DECIDE_DESCRIPTION,
  CANDIDATE_LIST_DESCRIPTION,
  CandidateDecideInputSchema,
  CandidateListInputSchema,
  FEED_INGEST_DESCRIPTION,
  FeedIngestInputSchema,
  RECEIPT_GET_DESCRIPTION,
  ReceiptGetInputSchema,
  STATUS_DESCRIPTION,
  StatusInputSchema,
  UNIT_SUBMIT_DESCRIPTION,
  UNIT_TAKE_DESCRIPTION,
  UnitSubmitInputSchema,
  UnitTakeInputSchema,
} from './tools/index.js';

/** Descriptor exportable de una tool: nombre, descripción y JSON Schema. */
export interface IToolSchemaDescriptor {
  name: ToolName;
  description: string;
  input_schema: Record<string, unknown>;
}

const TOOL_ENTRIES: Array<{ name: ToolName; description: string; schema: z.ZodType }> = [
  { name: 'feed_ingest', description: FEED_INGEST_DESCRIPTION, schema: FeedIngestInputSchema },
  { name: 'unit_take', description: UNIT_TAKE_DESCRIPTION, schema: UnitTakeInputSchema },
  { name: 'unit_submit', description: UNIT_SUBMIT_DESCRIPTION, schema: UnitSubmitInputSchema },
  {
    name: 'candidate_list',
    description: CANDIDATE_LIST_DESCRIPTION,
    schema: CandidateListInputSchema,
  },
  {
    name: 'candidate_decide',
    description: CANDIDATE_DECIDE_DESCRIPTION,
    schema: CandidateDecideInputSchema,
  },
  { name: 'receipt_get', description: RECEIPT_GET_DESCRIPTION, schema: ReceiptGetInputSchema },
  { name: 'status', description: STATUS_DESCRIPTION, schema: StatusInputSchema },
];

/**
 * Catálogo derivable de las tools MCP: nombre, descripción y JSON Schema del
 * input. Lo consume `docs/tools.schema.json` (generado) y el test de drift.
 */
export function describeToolSchemas(): IToolSchemaDescriptor[] {
  return TOOL_ENTRIES.map((entry) => ({
    name: entry.name,
    description: entry.description,
    input_schema: z.toJSONSchema(entry.schema, { target: 'draft-2020-12' }) as Record<
      string,
      unknown
    >,
  }));
}
