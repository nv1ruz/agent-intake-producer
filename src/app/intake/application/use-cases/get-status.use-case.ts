import { EProcessStatus, type IProcessResponse } from '../../../../common/interfaces/index.js';
import type { IStatusPayloadDto, IStatusResultDto } from '../../domain/dtos/index.js';
import type {
  ICandidateRepository,
  IFeedRepository,
  IReceiptRepository,
  IUnitRepository,
} from '../../domain/repositories/index.js';
import type { ILogger } from '../../domain/services/logger.interface.js';
import {
  forbiddenForRole,
  internalErrorResponse,
  logUseCaseError,
} from '../process-response.utility.js';
import { TOOL_ROLES, type ToolName } from '../tool-role-policy.js';

const TOOL_NAME: ToolName = 'status';
/** Contadores operativos del productor (unidades por estado, recibos, candidatos). */
export class GetStatusUseCase {
  private readonly unitRepository: IUnitRepository;
  private readonly receiptRepository: IReceiptRepository;
  private readonly candidateRepository: ICandidateRepository;
  private readonly feedRepository: IFeedRepository;
  private readonly logger: ILogger;

  constructor(
    unitRepository: IUnitRepository,
    receiptRepository: IReceiptRepository,
    candidateRepository: ICandidateRepository,
    feedRepository: IFeedRepository,
    logger: ILogger,
  ) {
    this.unitRepository = unitRepository;
    this.receiptRepository = receiptRepository;
    this.candidateRepository = candidateRepository;
    this.feedRepository = feedRepository;
    this.logger = logger;
  }

  public async execute(payload: IStatusPayloadDto): Promise<IProcessResponse<IStatusResultDto>> {
    const forbidden = forbiddenForRole<IStatusResultDto>(
      payload.identity,
      TOOL_NAME,
      TOOL_ROLES[TOOL_NAME],
    );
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
      logUseCaseError(this.logger, 'status', error);
      return internalErrorResponse();
    }
  }
}
