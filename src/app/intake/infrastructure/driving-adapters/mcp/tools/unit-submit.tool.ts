import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import {
  CLAIM_CLASSES,
  CLAIM_VERDICTS,
  ExternalReferenceSchema,
  IdSchema,
  LongStringSchema,
  ShortStringSchema,
} from './shared-schemas.js';

export const EvidenceInputSchema = z.strictObject({
  record_uid: IdSchema,
  excerpt: LongStringSchema,
});

export const FindingInputSchema = z.strictObject({
  ref: ExternalReferenceSchema,
  note: LongStringSchema,
  symbol: ShortStringSchema.optional(),
});

export const ClaimInputSchema = z.strictObject({
  statement: LongStringSchema,
  class: z.enum(CLAIM_CLASSES),
  evidence: z.array(EvidenceInputSchema).min(1).max(1000),
  verdict: z.enum(CLAIM_VERDICTS),
  findings: z.array(FindingInputSchema).max(1000).optional(),
  missing: z.array(LongStringSchema).max(1000).optional(),
});

export const NoiseInputSchema = z.strictObject({
  disposition: z.literal('noise'),
  summary: LongStringSchema,
  statement: LongStringSchema,
  class: z.enum(CLAIM_CLASSES),
});

export const UnitSubmitResultSchema = z.union([
  NoiseInputSchema,
  z.strictObject({ claims: z.array(ClaimInputSchema).min(1).max(1000) }),
]);

export const UnitSubmitInputSchema = z.strictObject({
  lease_token: IdSchema,
  result: UnitSubmitResultSchema,
});

export function createUnitSubmitTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: `Submit the proposal for a leased unit: either {disposition:'noise', summary, statement, class} or {claims:[{statement, class, evidence:[{record_uid, excerpt}], verdict, findings, missing?}]}. The server verifies refs, composes, signs and stores receipts. ${ENVELOPE_NOTE}`,
    inputShape: UnitSubmitInputSchema.shape,
    invoke: (identity, input) =>
      runTool(identity, 'unit_submit', async () => {
        const parsed = UnitSubmitInputSchema.safeParse(input);
        if (!parsed.success) return fail(inputIssues(parsed.error));
        const response = await useCases.submitUnit.execute({
          identity,
          lease_token: parsed.data.lease_token,
          result: parsed.data.result,
        });
        return toEnvelope(response);
      }),
  };
}
