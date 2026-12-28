import { EProcessStatus, type IProcessResponse } from '../../../../common/interfaces/index.js';
import type { IReceiptGetPayloadDto, IReceiptGetResultDto } from '../../domain/dtos/index.js';
import type { IReceiptRepository } from '../../domain/repositories/index.js';
import type { ILogger } from '../../domain/services/logger.interface.js';
import {
  forbiddenForRole,
  internalErrorResponse,
  invalidResponse,
  logUseCaseError,
} from '../process-response.utility.js';
import { TOOL_ROLES, type ToolName } from '../tool-role-policy.js';

const TOOL_NAME: ToolName = 'receipt_get';
/**
 * Devuelve un recibo guardado tal cual, sin re-serializar ni re-firmar: el
 * consumidor lo verifica offline con `air-verify`.
 */
export class GetReceiptUseCase {
  private readonly receiptRepository: IReceiptRepository;
  private readonly logger: ILogger;

  constructor(receiptRepository: IReceiptRepository, logger: ILogger) {
    this.receiptRepository = receiptRepository;
    this.logger = logger;
  }

  public async execute(
    payload: IReceiptGetPayloadDto,
  ): Promise<IProcessResponse<IReceiptGetResultDto>> {
    const forbidden = forbiddenForRole<IReceiptGetResultDto>(
      payload.identity,
      TOOL_NAME,
      TOOL_ROLES[TOOL_NAME],
    );
    if (forbidden) return forbidden;

    try {
      const row = this.receiptRepository.findById(payload.receipt_id);
      if (!row) {
        return invalidResponse('receipt.not_found', `receipt ${payload.receipt_id} was not found`);
      }
      return {
        status: EProcessStatus.SUCCESS,
        message: 'Receipt found',
        data: { receipt: row.receipt },
      };
    } catch (error) {
      logUseCaseError(this.logger, 'receipt_get', error);
      return internalErrorResponse();
    }
  }
}
