import type { IIntakeUseCases } from '../../../application/index.js';
import type { ToolName } from './tool-catalog.js';
import type { IToolDefinition } from './tool-definition.interface.js';
import {
  createCandidateDecideTool,
  createCandidateListTool,
  createFeedIngestTool,
  createReceiptGetTool,
  createStatusTool,
  createUnitSubmitTool,
  createUnitTakeTool,
} from './tools/index.js';

/** Arma el mapa tool → definición a partir de los casos de uso cableados. */
export function buildToolset(useCases: IIntakeUseCases): Record<ToolName, IToolDefinition> {
  return {
    feed_ingest: createFeedIngestTool(useCases),
    unit_take: createUnitTakeTool(useCases),
    unit_submit: createUnitSubmitTool(useCases),
    candidate_list: createCandidateListTool(useCases),
    candidate_decide: createCandidateDecideTool(useCases),
    receipt_get: createReceiptGetTool(useCases),
    status: createStatusTool(useCases),
  };
}
