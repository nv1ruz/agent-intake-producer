import type { AgentIntakeClaimClass, AgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import {
  EProcessStatus,
  type IProcessIssue,
  type IProcessResponse,
} from '../../../../common/interfaces/index.js';
import type {
  IUnitSubmitPayloadDto,
  IUnitSubmitReceiptSummaryDto,
  IUnitSubmitResultDto,
} from '../../domain/dtos/index.js';
import type {
  ICandidateRepository,
  IProjectRepository,
  IReceiptRepository,
  IUnitRepository,
} from '../../domain/repositories/index.js';
import type {
  IClaimDraft,
  IReceiptSigner,
  IRefChecker,
  NormalizeStatementService,
  ReceiptComposerService,
} from '../../domain/services/index.js';
import type { ILogger } from '../../domain/services/logger.interface.js';
import type { IUnitOfWork } from '../../domain/services/unit-of-work.interface.js';
import {
  forbiddenForRole,
  internalErrorResponse,
  invalidResponse,
  logUseCaseError,
  receiptValidationIssues,
} from '../process-response.utility.js';
import { withWriteLock } from '../write-lock.js';

const TOOL_NAME = 'unit_submit';
const ALLOWED_ROLES = ['worker'] as const;

// El lease se pierde cuando `completeUnit` no afecta filas: se usa una excepción
// interna para revertir la transacción de escrituras antes de responder INVALID.
class LeaseLostError extends Error {}

interface IDedupePlan {
  mode: 'new' | 'duplicate' | 'reopen';
  dedupeKey: string;
  candidateId: string;
  referenceReceiptId: string | null;
  referenceContentHash: string | null;
  evidenceKeys: string[];
  insertCandidate: boolean;
}

interface IPendingReceipt {
  receipt: AgentIntakeReceipt;
  draft: IClaimDraft | null;
  plan: IDedupePlan | null;
}

function earlierIso(a: string, b: string): string {
  if (a <= b) return a;
  return b;
}

/**
 * Procesa la propuesta de un agente sobre una unidad en lease.
 *
 * El agente manda contenido (claims o noise), no el recibo: el actor, el
 * lineage con `feed_commitments`, los timestamps y la firma los compone el
 * productor. La verificación de refs corre acá con identidad
 * `service:ref-checker`, así un `grounded` nunca es autoverificación.
 * Los rechazos de validación no escriben ni cierran la unidad: el agente
 * reintenta con el mismo lease hasta el TTL.
 */
export class SubmitUnitUseCase {
  private readonly unitRepository: IUnitRepository;
  private readonly projectRepository: IProjectRepository;
  private readonly receiptRepository: IReceiptRepository;
  private readonly candidateRepository: ICandidateRepository;
  private readonly receiptComposer: ReceiptComposerService;
  private readonly refChecker: IRefChecker;
  private readonly signer: IReceiptSigner;
  private readonly logger: ILogger;
  private readonly normalizeStatement: NormalizeStatementService;
  private readonly generateId: () => string;
  private readonly unitOfWork: IUnitOfWork;

  constructor(
    unitRepository: IUnitRepository,
    projectRepository: IProjectRepository,
    receiptRepository: IReceiptRepository,
    candidateRepository: ICandidateRepository,
    receiptComposer: ReceiptComposerService,
    refChecker: IRefChecker,
    signer: IReceiptSigner,
    logger: ILogger,
    normalizeStatement: NormalizeStatementService,
    generateId: () => string,
    unitOfWork: IUnitOfWork,
  ) {
    this.unitRepository = unitRepository;
    this.projectRepository = projectRepository;
    this.receiptRepository = receiptRepository;
    this.candidateRepository = candidateRepository;
    this.receiptComposer = receiptComposer;
    this.refChecker = refChecker;
    this.signer = signer;
    this.logger = logger;
    this.normalizeStatement = normalizeStatement;
    this.generateId = generateId;
    this.unitOfWork = unitOfWork;
  }

  public async execute(
    payload: IUnitSubmitPayloadDto,
  ): Promise<IProcessResponse<IUnitSubmitResultDto>> {
    const forbidden = forbiddenForRole<IUnitSubmitResultDto>(
      payload.identity,
      TOOL_NAME,
      ALLOWED_ROLES,
    );
    if (forbidden) return forbidden;

    try {
      return await withWriteLock(async () => {
        const leaseToken = payload.lease_token;
        const result = payload.result;
        const now = new Date();
        const issuedAt = now.toISOString();

        const unit = this.unitRepository.findLeasedUnitByToken(leaseToken);
        if (!unit) {
          return invalidResponse('lease.invalid', 'lease token does not match a leased unit');
        }
        if (unit.leaseExpiresAt && unit.leaseExpiresAt <= issuedAt) {
          return invalidResponse(
            'lease.expired',
            'the unit lease has expired; take the unit again',
          );
        }

        const unitRecords = this.unitRepository.listUnitRecordEntries(unit.id);
        const recordsByUid = new Map(unitRecords.map((entry) => [entry.uid, entry]));
        const startedAt = earlierIso(unit.updatedAt, issuedAt);
        const project = unit.projectId ? this.projectRepository.findById(unit.projectId) : null;

        const issues: IProcessIssue[] = [];
        const drafts: IClaimDraft[] = [];

        if ('claims' in result) {
          result.claims.forEach((claim, claimIndex) => {
            const citations: IClaimDraft['citations'] = [];
            claim.evidence.forEach((evidence, evidenceIndex) => {
              const path = `/result/claims/${claimIndex}/evidence/${evidenceIndex}`;
              const entry = recordsByUid.get(evidence.record_uid);
              if (!entry) {
                issues.push({
                  code: 'evidence.record_not_in_unit',
                  message: `record ${evidence.record_uid} is not part of the unit`,
                  path,
                });
                return;
              }
              if (!entry.record.text.includes(evidence.excerpt)) {
                issues.push({
                  code: 'evidence.excerpt_not_literal',
                  message: 'excerpt must be a literal substring of the record text',
                  path: `${path}/excerpt`,
                });
                return;
              }
              citations.push({ entry, excerpt: evidence.excerpt });
            });
            drafts.push({
              statement: claim.statement,
              className: claim.class as AgentIntakeClaimClass,
              verdict: claim.verdict,
              findings: (claim.findings ?? []).map((finding) => ({
                ref: finding.ref,
                note: finding.note,
                ...(finding.symbol ? { symbol: finding.symbol } : {}),
              })),
              missing: claim.missing ?? [],
              citations,
            });
          });
        }

        if (issues.length > 0) {
          return {
            status: EProcessStatus.INVALID,
            message: issues[0]?.message ?? 'Unit submission rejected',
            issues,
          };
        }

        const actor = { type: payload.identity.type, id: payload.identity.id };
        const params = {
          actor,
          unitId: unit.id,
          unitRecords,
          startedAt,
          issuedAt,
        };

        const pending: IPendingReceipt[] = [];
        if ('claims' in result) {
          const plannedInSubmission = new Map<string, { candidateId: string; receiptId: string }>();
          for (const draft of drafts) {
            const sourceKeys = draft.citations.map((citation) =>
              this.normalizeStatement.sourceKey(citation.entry.record.source),
            );
            let plan = this.resolveDedupe(unit.projectId, draft.statement, sourceKeys);
            const earlier = plannedInSubmission.get(plan.dedupeKey);
            if (earlier && (plan.mode === 'new' || plan.mode === 'reopen')) {
              plan = {
                ...plan,
                mode: 'duplicate',
                candidateId: earlier.candidateId,
                referenceReceiptId: earlier.receiptId,
                referenceContentHash: null,
                insertCandidate: false,
              };
            }
            const receiptId = `rcpt-${this.generateId()}`;
            if (plan.mode === 'new' || plan.mode === 'reopen') {
              plannedInSubmission.set(plan.dedupeKey, { candidateId: plan.candidateId, receiptId });
            }
            const refChecks = draft.findings.map((finding) =>
              this.refChecker.check(project?.repo ?? null, project?.branch ?? null, finding.ref),
            );
            const link = plan.referenceReceiptId
              ? {
                  receiptId: plan.referenceReceiptId,
                  ...(plan.referenceContentHash ? { contentHash: plan.referenceContentHash } : {}),
                }
              : null;
            const receipt = this.receiptComposer.composeClaimReceipt({
              ...params,
              receiptId,
              draft,
              refChecks,
              ...(plan.mode === 'duplicate' && link ? { duplicateOf: link } : {}),
              ...(plan.mode === 'reopen' && link ? { resurfacedFrom: link } : {}),
            });
            pending.push({ receipt, draft, plan });
          }
        } else {
          pending.push({
            receipt: this.receiptComposer.composeNoiseReceipt({
              ...params,
              draft: {
                statement: result.statement,
                className: result.class as AgentIntakeClaimClass,
                summary: result.summary,
              },
            }),
            draft: null,
            plan: null,
          });
        }

        const contractIssues = pending.flatMap((item) => receiptValidationIssues(item.receipt));
        if (contractIssues.length > 0) {
          return {
            status: EProcessStatus.INVALID,
            message: contractIssues[0]?.message ?? 'Receipt validation failed',
            issues: contractIssues,
          };
        }

        const signedPending: IPendingReceipt[] = [];
        for (const item of pending) {
          const signed = await this.signer.sign(item.receipt, issuedAt);
          const signedIssues = receiptValidationIssues(signed);
          if (signedIssues.length > 0) {
            return {
              status: EProcessStatus.INVALID,
              message: signedIssues[0]?.message ?? 'Signed receipt validation failed',
              issues: signedIssues,
            };
          }
          signedPending.push({ ...item, receipt: signed });
        }

        const summaries: IUnitSubmitReceiptSummaryDto[] = signedPending.map(({ receipt }) => ({
          receipt_id: receipt.receipt_id,
          claim_level: receipt.outcome.claim_level ?? null,
          content_hash: receipt.integrity?.content_hash.value ?? '',
        }));

        // Recibos, estado de candidatos y cierre de la unidad son una sola unidad
        // atómica: o queda todo o no queda nada.
        try {
          this.unitOfWork.run(() => {
            for (const { receipt, draft, plan } of signedPending) {
              this.receiptRepository.save({
                receiptId: receipt.receipt_id,
                unitId: unit.id,
                parentReceiptId: null,
                candidateId: plan?.candidateId ?? null,
                dedupeKey: plan?.dedupeKey ?? null,
                projectId: unit.projectId,
                claimLevel: receipt.outcome.claim_level ?? null,
                contentHash: receipt.integrity?.content_hash.value ?? null,
                receipt,
                createdAt: issuedAt,
              });
              if (plan && draft) {
                if (plan.insertCandidate) {
                  this.candidateRepository.insert({
                    id: plan.candidateId,
                    projectId: unit.projectId,
                    dedupeKey: plan.dedupeKey,
                    status: 'open',
                    receiptId: receipt.receipt_id,
                    statement: draft.statement,
                    claimClass: draft.className,
                    createdAt: issuedAt,
                    updatedAt: issuedAt,
                  });
                }
                this.candidateRepository.recordEvidence(
                  plan.candidateId,
                  plan.evidenceKeys,
                  issuedAt,
                );
              }
            }

            const done = this.unitRepository.completeUnit(unit.id, leaseToken, issuedAt);
            if (!done) throw new LeaseLostError();
          });
        } catch (error) {
          if (error instanceof LeaseLostError) {
            return invalidResponse('lease.invalid', 'lease token does not match a leased unit');
          }
          throw error;
        }

        this.logger.event('info', 'unit.submitted', {
          unit_id: unit.id,
          receipts: summaries.length,
          actor: payload.identity.id,
        });

        return {
          status: EProcessStatus.SUCCESS,
          message: 'Unit submitted',
          data: { receipts: summaries },
        };
      });
    } catch (error) {
      logUseCaseError(this.logger, 'unit_submit', error);
      return internalErrorResponse();
    }
  }

  private resolveDedupe(
    projectId: string | null,
    statement: string,
    evidenceKeys: string[],
  ): IDedupePlan {
    const dedupeKey = this.normalizeStatement.normalizeStatement(statement);
    const keys = [...new Set(evidenceKeys)];

    const open = this.candidateRepository.findOpenByDedupe(dedupeKey, projectId);
    if (open) {
      return {
        mode: 'duplicate',
        dedupeKey,
        candidateId: open.candidate.id,
        referenceReceiptId: open.candidate.receiptId,
        referenceContentHash: open.contentHash,
        evidenceKeys: keys,
        insertCandidate: false,
      };
    }

    const decided = this.candidateRepository.findLatestDecidedByDedupe(dedupeKey, projectId);
    if (!decided) {
      return {
        mode: 'new',
        dedupeKey,
        candidateId: this.generateId(),
        referenceReceiptId: null,
        referenceContentHash: null,
        evidenceKeys: keys,
        insertCandidate: true,
      };
    }

    if (decided.candidate.status === 'accepted') {
      return {
        mode: 'duplicate',
        dedupeKey,
        candidateId: decided.candidate.id,
        referenceReceiptId: decided.candidate.receiptId,
        referenceContentHash: decided.contentHash,
        evidenceKeys: keys,
        insertCandidate: false,
      };
    }

    const known = new Set(this.candidateRepository.listEvidenceKeys(decided.candidate.id));
    const hasNewEvidence = keys.some((key) => !known.has(key));
    if (hasNewEvidence) {
      return {
        mode: 'reopen',
        dedupeKey,
        candidateId: this.generateId(),
        referenceReceiptId: decided.candidate.receiptId,
        referenceContentHash: decided.contentHash,
        evidenceKeys: keys,
        insertCandidate: true,
      };
    }

    return {
      mode: 'duplicate',
      dedupeKey,
      candidateId: decided.candidate.id,
      referenceReceiptId: decided.candidate.receiptId,
      referenceContentHash: decided.contentHash,
      evidenceKeys: keys,
      insertCandidate: false,
    };
  }
}
