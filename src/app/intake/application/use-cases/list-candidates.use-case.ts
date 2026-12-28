import { EProcessStatus, type IProcessResponse } from '../../../../common/interfaces/index.js';
import type {
  ICandidateEvidenceDto,
  ICandidateListPayloadDto,
  ICandidateListResultDto,
  ICandidateSummaryDto,
} from '../../domain/dtos/index.js';
import type { ICandidateRepository, IReceiptRepository } from '../../domain/repositories/index.js';
import { sourceKeyOf } from '../../domain/services/index.js';
import type { ILogger } from '../../domain/services/logger.interface.js';
import {
  forbiddenForRole,
  internalErrorResponse,
  logUseCaseError,
} from '../process-response.utility.js';
import { TOOL_ROLES, type ToolName } from '../tool-role-policy.js';

const TOOL_NAME: ToolName = 'candidate_list';
const DEFAULT_LIMIT = 50;

interface IReceiptEvidenceLike {
  kind: string;
  origin: string;
  ref?: unknown;
  excerpt?: string;
  summary: string;
}

function evidenceKey(item: IReceiptEvidenceLike): string {
  const ref = item.ref as { system?: string; type?: string; id?: string } | undefined;
  const refKey =
    ref?.system && ref.type && ref.id
      ? sourceKeyOf({ system: ref.system, type: ref.type, id: ref.id })
      : '';
  return `${item.kind}\u0000${item.origin}\u0000${refKey}\u0000${item.excerpt ?? ''}`;
}

/**
 * Vista de la mañana: candidatos abiertos con su evidencia agregada.
 * Las menciones y la evidencia única salen de todos los recibos
 * `candidate`/`duplicate` de la misma cadena de dedupe.
 */
export class ListCandidatesUseCase {
  private readonly candidateRepository: ICandidateRepository;
  private readonly receiptRepository: IReceiptRepository;
  private readonly logger: ILogger;

  constructor(
    candidateRepository: ICandidateRepository,
    receiptRepository: IReceiptRepository,
    logger: ILogger,
  ) {
    this.candidateRepository = candidateRepository;
    this.receiptRepository = receiptRepository;
    this.logger = logger;
  }

  public async execute(
    payload: ICandidateListPayloadDto,
  ): Promise<IProcessResponse<ICandidateListResultDto>> {
    const forbidden = forbiddenForRole<ICandidateListResultDto>(
      payload.identity,
      TOOL_NAME,
      TOOL_ROLES[TOOL_NAME],
    );
    if (forbidden) return forbidden;

    try {
      const { project, limit = DEFAULT_LIMIT } = payload;
      const claimClass = payload.class;
      const rows = this.candidateRepository.listOpen(project ?? null);

      const candidates: ICandidateSummaryDto[] = [];
      for (const row of rows) {
        if (claimClass && row.claimClass !== claimClass) continue;
        const headEntity = this.receiptRepository.findById(row.receiptId);
        if (!headEntity) continue;
        const head = headEntity.receipt;

        const mentions = this.receiptRepository.listSupportingByCandidateId(row.id);
        let mentionCount = 0;
        const seen = new Set<string>();
        const evidence: ICandidateEvidenceDto[] = [];
        for (const receipt of mentions) {
          if (
            receipt.outcome.disposition !== 'candidate' &&
            receipt.outcome.disposition !== 'duplicate'
          )
            continue;
          mentionCount += 1;
          for (const item of receipt.evidence) {
            const key = evidenceKey(item);
            if (seen.has(key)) continue;
            seen.add(key);
            evidence.push({
              id: item.id,
              kind: item.kind,
              origin: item.origin,
              summary: item.summary,
              ...(item.ref ? { ref: item.ref } : {}),
              ...(item.excerpt ? { excerpt: item.excerpt } : {}),
            });
          }
        }

        candidates.push({
          receipt_id: row.receiptId,
          title: head.outcome.candidate?.title ?? head.claim.statement,
          summary: head.outcome.candidate?.summary ?? head.claim.statement,
          class: head.claim.class,
          project: row.projectId,
          claim_level: head.outcome.claim_level ?? null,
          mentions: mentionCount,
          created_at: row.createdAt,
          evidence,
        });
        if (candidates.length >= limit) break;
      }

      return {
        status: EProcessStatus.SUCCESS,
        message: 'Candidates listed',
        data: { candidates },
      };
    } catch (error) {
      logUseCaseError(this.logger, 'candidate_list', error);
      return internalErrorResponse();
    }
  }
}
