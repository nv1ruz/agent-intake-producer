import { EProcessStatus, type IProcessResponse } from '../../../../common/interfaces/index.js';
import type { IReceiptGetPayloadDto, IReceiptGetResultDto } from '../../domain/dtos/index.js';
import type { IIdentityEntity } from '../../domain/entities/index.js';
import type { IReceiptRepository } from '../../domain/repositories/index.js';

const TOOL_NAME = 'receipt_get';
const ALLOWED_ROLES = ['human', 'reader'] as const;

export class GetReceiptUseCase {
  private readonly receiptRepository: IReceiptRepository;

  constructor(receiptRepository: IReceiptRepository) {
    this.receiptRepository = receiptRepository;
  }

  public async execute(
    payload: IReceiptGetPayloadDto,
  ): Promise<IProcessResponse<IReceiptGetResultDto>> {
    const forbidden = this.checkAccess(payload.identity);
    if (forbidden) return forbidden;

    try {
      const row = this.receiptRepository.findById(payload.receipt_id);
      if (!row) {
        const message = `receipt ${payload.receipt_id} was not found`;
        return {
          status: EProcessStatus.INVALID,
          message,
          issues: [{ code: 'receipt.not_found', message }],
        };
      }
      return {
        status: EProcessStatus.SUCCESS,
        message: 'Receipt found',
        data: { receipt: row.receipt },
      };
    } catch (error) {
      return {
        status: EProcessStatus.ERROR,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private checkAccess(identity: IIdentityEntity): IProcessResponse<IReceiptGetResultDto> | null {
    if ((ALLOWED_ROLES as readonly string[]).includes(identity.role)) return null;
    const message = `identity '${identity.id}' with role '${identity.role}' cannot call '${TOOL_NAME}'`;
    return {
      status: EProcessStatus.INVALID,
      message,
      issues: [{ code: 'auth.forbidden', message }],
    };
  }
}
