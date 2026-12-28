import { z } from 'zod';
import type { IIntakeUseCases } from '../../../../application/index.js';
import type { ILogger } from '../../../../domain/services/index.js';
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

export const EvidenceInputSchema = z
  .strictObject({
    record_uid: IdSchema.describe('uid of a record returned by unit_take.'),
    excerpt: LongStringSchema.describe('Literal substring of the cited record text.'),
  })
  .describe('Citation of a unit record as evidence.');

export const FindingInputSchema = z
  .strictObject({
    ref: ExternalReferenceSchema.describe(
      'Reference to the artifact found, e.g. a git file at a commit sha.',
    ),
    note: LongStringSchema.describe('Why this finding matters for the claim.'),
    symbol: ShortStringSchema.optional().describe(
      'Optional symbol name inside the referenced file.',
    ),
  })
  .describe('Repository finding supporting the claim.');

export const ClaimInputSchema = z
  .strictObject({
    statement: LongStringSchema.describe(
      'The claim in one sentence: what is wrong, missing or wanted.',
    ),
    class: z
      .enum(CLAIM_CLASSES)
      .describe('Claim class: bug, feature, question, docs_gap or incident.'),
    evidence: z
      .array(EvidenceInputSchema)
      .min(1)
      .max(1000)
      .describe('Cited records backing the claim; at least one.'),
    verdict: z.enum(CLAIM_VERDICTS).describe('Investigation verdict: located, absent or unclear.'),
    findings: z
      .array(FindingInputSchema)
      .max(1000)
      .optional()
      .describe('Findings from investigating the project repository.'),
    missing: z
      .array(LongStringSchema)
      .max(1000)
      .optional()
      .describe('What is still missing to act on the claim.'),
  })
  .describe('One candidate claim extracted from the unit.');

export const NoiseInputSchema = z
  .strictObject({
    disposition: z.literal('noise').describe('Marks the unit as having no actionable claim.'),
    summary: LongStringSchema.describe('Why the unit is noise.'),
    statement: LongStringSchema.describe('What the unit said, in one sentence.'),
    class: z.enum(CLAIM_CLASSES).describe('Closest claim class for the noise statement.'),
  })
  .describe('Noise proposal for a unit with no actionable claim.');

export const UnitSubmitResultSchema = z
  .union([
    NoiseInputSchema,
    z.strictObject({
      claims: z
        .array(ClaimInputSchema)
        .min(1)
        .max(1000)
        .describe('One or more claims extracted from the unit.'),
    }),
  ])
  .describe('Either a noise disposition or a list of claims.');

export const UnitSubmitInputSchema = z.strictObject({
  lease_token: IdSchema.describe('Lease token returned by unit_take.'),
  result: UnitSubmitResultSchema.describe('Proposal for the unit: noise or one or more claims.'),
});

export const UNIT_SUBMIT_DESCRIPTION = `Submit the proposal for a leased unit: either {disposition:'noise', summary, statement, class} or {claims:[{statement, class, evidence:[{record_uid, excerpt}], verdict, findings, missing?}]}. The server verifies refs, composes, signs and stores receipts. ${ENVELOPE_NOTE}`;

export function createUnitSubmitTool(useCases: IIntakeUseCases, logger: ILogger): IToolDefinition {
  return {
    description: UNIT_SUBMIT_DESCRIPTION,
    inputShape: UnitSubmitInputSchema.shape,
    invoke: (identity, input) =>
      runTool(
        identity,
        'unit_submit',
        async () => {
          const parsed = UnitSubmitInputSchema.safeParse(input);
          if (!parsed.success) return fail(inputIssues(parsed.error));
          const response = await useCases.submitUnit.execute({
            identity,
            lease_token: parsed.data.lease_token,
            result: parsed.data.result,
          });
          return toEnvelope(response);
        },
        logger,
      ),
  };
}
