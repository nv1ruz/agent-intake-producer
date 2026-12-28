import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import type { IUnitSubmitResultInputDto } from '../../../../domain/dtos/index.js';
import { ENVELOPE_NOTE, type IToolDefinition } from '../tool-definition.interface.js';
import { fail, inputIssues, runTool, toEnvelope } from '../tool-envelope.js';
import { CLAIM_CLASSES } from './shared-schemas.js';

const ClaimRefSchema = z.looseObject({
  system: z.string().min(1),
  type: z.string().min(1),
  id: z.string().min(1),
});

const EvidenceInputSchema = z.looseObject({
  record_uid: z.string().min(1),
  excerpt: z.string().min(1),
});

const FindingInputSchema = z.looseObject({
  ref: ClaimRefSchema,
  note: z.string().min(1),
  symbol: z.string().min(1).optional(),
});

const ClaimInputSchema = z.looseObject({
  statement: z.string().min(1),
  class: z.enum(CLAIM_CLASSES),
  evidence: z.array(EvidenceInputSchema).min(1),
  verdict: z.enum(['located', 'absent', 'unclear']),
  findings: z.array(FindingInputSchema).optional(),
  missing: z.array(z.string().min(1)).optional(),
});

const NoiseInputSchema = z.looseObject({
  disposition: z.literal('noise'),
  summary: z.string().min(1),
  statement: z.string().min(1),
  class: z.enum(CLAIM_CLASSES),
});

const UnitSubmitResultSchema = z.union([
  NoiseInputSchema,
  z.looseObject({ claims: z.array(ClaimInputSchema).min(1) }),
]);

const UnitSubmitInputSchema = z.looseObject({
  lease_token: z.string().min(1),
  result: UnitSubmitResultSchema,
});

export function createUnitSubmitTool(useCases: IIntakeUseCases): IToolDefinition {
  return {
    description: `Submit the proposal for a leased unit: either {disposition:'noise', summary, statement, class} or {claims:[{statement, class, evidence:[{record_uid, excerpt}], verdict, findings, missing?}]}. The server verifies refs, composes, signs and stores receipts. ${ENVELOPE_NOTE}`,
    inputShape: {
      lease_token: z.string(),
      result: z.unknown(),
    },
    invoke: (identity, input) =>
      runTool(identity, 'unit_submit', async () => {
        const parsed = UnitSubmitInputSchema.safeParse(input);
        if (!parsed.success) return fail(inputIssues(parsed.error));
        const response = await useCases.submitUnit.execute({
          identity,
          lease_token: parsed.data.lease_token,
          result: parsed.data.result as unknown as IUnitSubmitResultInputDto,
        });
        return toEnvelope(response);
      }),
  };
}
