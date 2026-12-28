import type { z } from 'zod';
import type { IIntakeUseCases, ToolName } from '../../../application/index.js';
import type { ILogger } from '../../../domain/services/index.js';
import type { IToolDefinition } from './tool-definition.interface.js';
import {
  CANDIDATE_DECIDE_DESCRIPTION,
  CANDIDATE_LIST_DESCRIPTION,
  CandidateDecideInputSchema,
  CandidateListInputSchema,
  createCandidateDecideTool,
  createCandidateListTool,
  createFeedIngestTool,
  createReceiptGetTool,
  createStatusTool,
  createUnitSubmitTool,
  createUnitTakeTool,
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

/** Definición estática de una tool: descripción, schema completo y factory. */
export interface IToolSpec {
  description: string;
  schema: z.ZodType;
  create: (useCases: IIntakeUseCases, logger: ILogger) => IToolDefinition;
}

/**
 * Única lista de tools del adaptador.
 *
 * El `Record<ToolName, IToolSpec>` ata las claves a `TOOL_ROLES`: falta una
 * tool o sobra una y no compila. Registro MCP y catálogo de schemas derivan
 * de acá para no mantener tres listas en paralelo.
 */
export const TOOL_SPECS: Record<ToolName, IToolSpec> = {
  feed_ingest: {
    description: FEED_INGEST_DESCRIPTION,
    schema: FeedIngestInputSchema,
    create: createFeedIngestTool,
  },
  unit_take: {
    description: UNIT_TAKE_DESCRIPTION,
    schema: UnitTakeInputSchema,
    create: createUnitTakeTool,
  },
  unit_submit: {
    description: UNIT_SUBMIT_DESCRIPTION,
    schema: UnitSubmitInputSchema,
    create: createUnitSubmitTool,
  },
  candidate_list: {
    description: CANDIDATE_LIST_DESCRIPTION,
    schema: CandidateListInputSchema,
    create: createCandidateListTool,
  },
  candidate_decide: {
    description: CANDIDATE_DECIDE_DESCRIPTION,
    schema: CandidateDecideInputSchema,
    create: createCandidateDecideTool,
  },
  receipt_get: {
    description: RECEIPT_GET_DESCRIPTION,
    schema: ReceiptGetInputSchema,
    create: createReceiptGetTool,
  },
  status: {
    description: STATUS_DESCRIPTION,
    schema: StatusInputSchema,
    create: createStatusTool,
  },
};

function toolSpecs(): Array<[ToolName, IToolSpec]> {
  return Object.entries(TOOL_SPECS) as Array<[ToolName, IToolSpec]>;
}

/** Arma el mapa tool → definición a partir de los casos de uso cableados. */
export function buildToolset(
  useCases: IIntakeUseCases,
  logger: ILogger,
): Record<ToolName, IToolDefinition> {
  const toolset = {} as Record<ToolName, IToolDefinition>;
  for (const [name, spec] of toolSpecs()) {
    toolset[name] = spec.create(useCases, logger);
  }
  return toolset;
}
