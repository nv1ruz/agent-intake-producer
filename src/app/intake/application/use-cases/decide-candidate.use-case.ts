import { type AgentIntakeReceipt, validateAgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import {
  EProcessStatus,
  type IProcessIssue,
  type IProcessResponse,
} from '../../../../common/interfaces/index.js';
import type {
  ICandidateDecidePayloadDto,
  ICandidateDecideResultDto,
} from '../../domain/dtos/index.js';
import type { IIdentityEntity } from '../../domain/entities/index.js';
import type { ICandidateRepository, IReceiptRepository } from '../../domain/repositories/index.js';
import type { IReceiptSigner, ReceiptComposerService } from '../../domain/services/index.js';
import type { ILogger } from '../../domain/services/logger.interface.js';
import { withWriteLock } from '../write-lock.js';

const TOOL_NAME = 'candidate_decide';
const ALLOWED_ROLES = ['human'] as const;

export class DecideCandidateUseCase {
  private readonly receiptRepository: IReceiptRepository;
  private readonly candidateRepository: ICandidateRepository;
  private readonly receiptComposer: ReceiptComposerService;
  private readonly signer: IReceiptSigner;
  private readonly logger: ILogger;

  constructor(
    receiptRepository: IReceiptRepository,
    candidateRepository: ICandidateRepository,
    receiptComposer: ReceiptComposerService,
    signer: IReceiptSigner,
    logger: ILogger,
  ) {
    this.receiptRepository = receiptRepository;
    this.candidateRepository = candidateRepository;
    this.receiptComposer = receiptComposer;
    this.signer = signer;
    this.logger = logger;
  }

  public async execute(
    payload: ICandidateDecidePayloadDto,
  ): Promise<IProcessResponse<ICandidateDecideResultDto>> {
    const forbidden = this.checkAccess(payload.identity);
    if (forbidden) return forbidden;
    if (payload.identity.type !== 'human') {
      return this.invalid(
        'auth.forbidden',
        'only a human identity can accept or reject a candidate',
      );
    }

    try {
      return await withWriteLock(async () => {
        const receiptId = payload.receipt_id;
        const decision = payload.decision;
        const notes = payload.notes;

        const row = this.receiptRepository.findById(receiptId);
        if (!row) {
          return this.invalid('candidate.not_found', `receipt ${receiptId} was not found`);
        }
        const original = row.receipt;
        if (original.outcome.disposition !== 'candidate') {
          return this.invalid(
            'candidate.not_candidate',
            `receipt ${receiptId} is not a candidate (${original.outcome.disposition})`,
          );
        }

        const decided = this.receiptRepository.findByParentId(receiptId);
        if (decided) {
          return this.invalid(
            'candidate.already_decided',
            `candidate ${receiptId} was already decided by ${decided.receiptId}`,
          );
        }
        const candidateRow = row.candidateId
          ? this.candidateRepository.findById(row.candidateId)
          : null;
        const isOpen = candidateRow?.status === 'open' && candidateRow.receiptId === receiptId;
        if (!isOpen) {
          return this.invalid(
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
        const composedIssues = this.validationIssues(composed);
        if (composedIssues.length > 0) {
          return {
            status: EProcessStatus.INVALID,
            message: composedIssues[0]?.message ?? 'Decision receipt validation failed',
            issues: composedIssues,
          };
        }

        const signed = await this.signer.sign(composed, occurredAt);
        const signedIssues = this.validationIssues(signed);
        if (signedIssues.length > 0) {
          return {
            status: EProcessStatus.INVALID,
            message: signedIssues[0]?.message ?? 'Signed decision receipt validation failed',
            issues: signedIssues,
          };
        }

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
      return {
        status: EProcessStatus.ERROR,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private validationIssues(receipt: AgentIntakeReceipt): IProcessIssue[] {
    const result = validateAgentIntakeReceipt(receipt);
    if (result.ok) return [];
    return result.issues.map((issue) => ({
      code: issue.code,
      message: issue.message,
      path: issue.path,
    }));
  }

  private invalid(code: string, message: string): IProcessResponse<ICandidateDecideResultDto> {
    return {
      status: EProcessStatus.INVALID,
      message,
      issues: [{ code, message }],
    };
  }

  private checkAccess(
    identity: IIdentityEntity,
  ): IProcessResponse<ICandidateDecideResultDto> | null {
    if ((ALLOWED_ROLES as readonly string[]).includes(identity.role)) return null;
    const message = `identity '${identity.id}' with role '${identity.role}' cannot call '${TOOL_NAME}'`;
    return this.invalid('auth.forbidden', message);
  }
}
