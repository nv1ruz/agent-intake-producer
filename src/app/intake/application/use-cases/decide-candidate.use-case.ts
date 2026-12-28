import { EProcessStatus, type IProcessResponse } from '../../../../common/interfaces/index.js';
import type {
  ICandidateDecidePayloadDto,
  ICandidateDecideResultDto,
} from '../../domain/dtos/index.js';
import type { ICandidateRepository, IReceiptRepository } from '../../domain/repositories/index.js';
import type { IReceiptSigner, ReceiptComposerService } from '../../domain/services/index.js';
import type { IWriteLock } from '../ports/index.js';
import type { ILogger } from '../ports/logger.interface.js';
import type { IUnitOfWork } from '../ports/unit-of-work.interface.js';
import {
  forbiddenForRole,
  internalErrorResponse,
  invalidFromIssues,
  invalidResponse,
  logUseCaseError,
  receiptValidationIssues,
} from '../process-response.utility.js';
import { TOOL_ROLES, type ToolName } from '../tool-role-policy.js';

const TOOL_NAME: ToolName = 'candidate_decide';
/**
 * Registra la decisión humana sobre un candidato como un recibo nuevo que
 * supersede al original (el original es inmutable).
 *
 * El `actor` del recibo es el productor (el que firma); el humano va en
 * `outcome.acceptance.actor`, por lo que la aceptación nunca es autoaceptación.
 * El `claim_level` se deriva de los campos: sólo sube a `accepted` si el
 * candidato ya soportaba `grounded`.
 */
export class DecideCandidateUseCase {
  private readonly writeLock: IWriteLock;
  private readonly receiptRepository: IReceiptRepository;
  private readonly candidateRepository: ICandidateRepository;
  private readonly receiptComposer: ReceiptComposerService;
  private readonly signer: IReceiptSigner;
  private readonly logger: ILogger;
  private readonly unitOfWork: IUnitOfWork;

  constructor(
    receiptRepository: IReceiptRepository,
    candidateRepository: ICandidateRepository,
    receiptComposer: ReceiptComposerService,
    signer: IReceiptSigner,
    logger: ILogger,
    unitOfWork: IUnitOfWork,
    writeLock: IWriteLock,
  ) {
    this.receiptRepository = receiptRepository;
    this.candidateRepository = candidateRepository;
    this.receiptComposer = receiptComposer;
    this.signer = signer;
    this.logger = logger;
    this.unitOfWork = unitOfWork;
    this.writeLock = writeLock;
  }

  public async execute(
    payload: ICandidateDecidePayloadDto,
  ): Promise<IProcessResponse<ICandidateDecideResultDto>> {
    const forbidden = forbiddenForRole<ICandidateDecideResultDto>(
      payload.identity,
      TOOL_NAME,
      TOOL_ROLES[TOOL_NAME],
    );
    if (forbidden) return forbidden;
    if (payload.identity.type !== 'human') {
      return invalidResponse(
        'auth.forbidden',
        'only a human identity can accept or reject a candidate',
      );
    }

    try {
      return await this.writeLock.run(async () => {
        const receiptId = payload.receipt_id;
        const decision = payload.decision;
        const notes = payload.notes;

        const row = this.receiptRepository.findById(receiptId);
        if (!row) {
          return invalidResponse('candidate.not_found', `receipt ${receiptId} was not found`);
        }
        const original = row.receipt;
        if (original.outcome.disposition !== 'candidate') {
          return invalidResponse(
            'candidate.not_candidate',
            `receipt ${receiptId} is not a candidate (${original.outcome.disposition})`,
          );
        }

        const decided = this.receiptRepository.findByParentId(receiptId);
        if (decided) {
          return invalidResponse(
            'candidate.already_decided',
            `candidate ${receiptId} was already decided by ${decided.receiptId}`,
          );
        }
        const candidateRow = row.candidateId
          ? this.candidateRepository.findById(row.candidateId)
          : null;
        const isOpen = candidateRow?.status === 'open' && candidateRow.receiptId === receiptId;
        if (!isOpen) {
          return invalidResponse(
            'candidate.already_decided',
            `candidate ${receiptId} is no longer open`,
          );
        }

        const occurredAt = new Date().toISOString();
        const composed = this.receiptComposer.composeDecisionReceipt({
          actor: this.signer.signer,
          original,
          decision,
          decider: { type: 'human', id: payload.identity.id },
          occurredAt,
          ...(notes ? { notes } : {}),
        });
        const composedIssues = receiptValidationIssues(composed);
        if (composedIssues.length > 0) {
          return invalidFromIssues(composedIssues, 'Decision receipt validation failed');
        }

        const signed = await this.signer.sign(composed, occurredAt);
        const signedIssues = receiptValidationIssues(signed);
        if (signedIssues.length > 0) {
          return invalidFromIssues(signedIssues, 'Signed decision receipt validation failed');
        }

        // El recibo de decisión y el estado del candidato son una sola unidad:
        // si falla el segundo, el recibo no debe quedar huérfano.
        this.unitOfWork.run(() => {
          this.receiptRepository.save({
            receiptId: signed.receipt_id,
            unitId: row.unitId,
            parentReceiptId: receiptId,
            candidateId: row.candidateId,
            dedupeKey: row.dedupeKey,
            projectId: row.projectId,
            claimLevel: signed.outcome.claim_level ?? null,
            contentHash: signed.integrity?.content_hash.value ?? null,
            receipt: signed,
            createdAt: occurredAt,
          });
          if (row.candidateId) {
            this.candidateRepository.setStatus(
              row.candidateId,
              decision === 'accepted' ? 'accepted' : 'dismissed',
              occurredAt,
            );
          }
        });

        this.logger.event('info', 'candidate.decided', {
          candidate_id: row.candidateId,
          receipt_id: signed.receipt_id,
          decision,
          actor: payload.identity.id,
        });

        return {
          status: EProcessStatus.SUCCESS,
          message: 'Candidate decision recorded',
          data: { receipt: signed },
        };
      });
    } catch (error) {
      logUseCaseError(this.logger, 'candidate_decide', error);
      return internalErrorResponse();
    }
  }
}
