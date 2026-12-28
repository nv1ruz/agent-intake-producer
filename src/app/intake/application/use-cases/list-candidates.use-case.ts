import { EProcessStatus, type IProcessResponse } from '../../../../common/interfaces/index.js';
import type {
  ICandidateEvidenceDto,
  ICandidateListPayloadDto,
  ICandidateListResultDto,
  ICandidateSummaryDto,
} from '../../domain/dtos/index.js';
import type { IIdentityEntity } from '../../domain/entities/index.js';
import type { ICandidateRepository, IReceiptRepository } from '../../domain/repositories/index.js';

const TOOL_NAME = 'candidate_list';
const ALLOWED_ROLES = ['human', 'reader'] as const;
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
  const refKey = ref ? `${ref.system}:${ref.type}:${ref.id}` : '';
  return `${item.kind}\u0000${item.origin}\u0000${refKey}\u0000${item.excerpt ?? ''}`;
}

export class ListCandidatesUseCase {
  private readonly candidateRepository: ICandidateRepository;
  private readonly receiptRepository: IReceiptRepository;

  constructor(candidateRepository: ICandidateRepository, receiptRepository: IReceiptRepository) {
    this.candidateRepository = candidateRepository;
    this.receiptRepository = receiptRepository;
  }

  public async execute(
    payload: ICandidateListPayloadDto,
  ): Promise<IProcessResponse<ICandidateListResultDto>> {
    const forbidden = this.checkAccess(payload.identity);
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
      return {
        status: EProcessStatus.ERROR,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private checkAccess(identity: IIdentityEntity): IProcessResponse<ICandidateListResultDto> | null {
    if ((ALLOWED_ROLES as readonly string[]).includes(identity.role)) return null;
    const message = `identity '${identity.id}' with role '${identity.role}' cannot call '${TOOL_NAME}'`;
    return {
      status: EProcessStatus.INVALID,
      message,
      issues: [{ code: 'auth.forbidden', message }],
    };
  }
}
