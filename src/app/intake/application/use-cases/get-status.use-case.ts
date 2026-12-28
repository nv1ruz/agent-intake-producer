import { EProcessStatus, type IProcessResponse } from '../../../../common/interfaces/index.js';
import type { IStatusPayloadDto, IStatusResultDto } from '../../domain/dtos/index.js';
import type { IIdentityEntity } from '../../domain/entities/index.js';
import type {
  ICandidateRepository,
  IFeedRepository,
  IReceiptRepository,
  IUnitRepository,
} from '../../domain/repositories/index.js';

const TOOL_NAME = 'status';
const ALLOWED_ROLES = ['human', 'reader'] as const;

export class GetStatusUseCase {
  private readonly unitRepository: IUnitRepository;
  private readonly receiptRepository: IReceiptRepository;
  private readonly candidateRepository: ICandidateRepository;
  private readonly feedRepository: IFeedRepository;

  constructor(
    unitRepository: IUnitRepository,
    receiptRepository: IReceiptRepository,
    candidateRepository: ICandidateRepository,
    feedRepository: IFeedRepository,
  ) {
    this.unitRepository = unitRepository;
    this.receiptRepository = receiptRepository;
    this.candidateRepository = candidateRepository;
    this.feedRepository = feedRepository;
  }

  public async execute(payload: IStatusPayloadDto): Promise<IProcessResponse<IStatusResultDto>> {
    const forbidden = this.checkAccess(payload.identity);
    if (forbidden) return forbidden;

    try {
      return {
        status: EProcessStatus.SUCCESS,
        message: 'Status retrieved',
        data: {
          units_pending: this.unitRepository.countByStatus('pending'),
          units_leased: this.unitRepository.countByStatus('leased'),
          units_done: this.unitRepository.countByStatus('done'),
          receipts: this.receiptRepository.count(),
          open_candidates: this.candidateRepository.countOpen(),
          last_ingest_at: this.feedRepository.lastIngestAt(),
        },
      };
    } catch (error) {
      return {
        status: EProcessStatus.ERROR,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private checkAccess(identity: IIdentityEntity): IProcessResponse<IStatusResultDto> | null {
    if ((ALLOWED_ROLES as readonly string[]).includes(identity.role)) return null;
    const message = `identity '${identity.id}' with role '${identity.role}' cannot call '${TOOL_NAME}'`;
    return {
      status: EProcessStatus.INVALID,
      message,
      issues: [{ code: 'auth.forbidden', message }],
    };
  }
}
