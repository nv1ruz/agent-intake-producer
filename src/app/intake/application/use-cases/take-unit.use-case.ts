import { EProcessStatus, type IProcessResponse } from '../../../../common/interfaces/index.js';
import type { IUnitTakePayloadDto, IUnitTakeResultDto } from '../../domain/dtos/index.js';
import type { IProjectRepository, IUnitRepository } from '../../domain/repositories/index.js';
import type { IWriteLock } from '../ports/index.js';
import type { ILogger } from '../ports/logger.interface.js';
import {
  forbiddenForRole,
  internalErrorResponse,
  logUseCaseError,
} from '../process-response.utility.js';
import { TOOL_ROLES, type ToolName } from '../tool-role-policy.js';

const DEFAULT_LEASE_SECONDS = 900;
const TOOL_NAME: ToolName = 'unit_take';
/**
 * Reserva la unidad pendiente más antigua con un lease con TTL.
 *
 * El claim es un update condicional (`status = 'pending'`): si otro worker
 * ganó la carrera, se reintenta con la siguiente unidad hasta agotar intentos.
 * El read-modify-write de `units` corre bajo `IWriteLock` como todo camino
 * que escribe: la expiración y el claim no pueden intercalarse con otro write.
 */
export class TakeUnitUseCase {
  private readonly writeLock: IWriteLock;
  private readonly unitRepository: IUnitRepository;
  private readonly projectRepository: IProjectRepository;
  private readonly logger: ILogger;
  private readonly generateId: () => string;

  constructor(
    unitRepository: IUnitRepository,
    projectRepository: IProjectRepository,
    logger: ILogger,
    generateId: () => string,
    writeLock: IWriteLock,
  ) {
    this.unitRepository = unitRepository;
    this.projectRepository = projectRepository;
    this.logger = logger;
    this.generateId = generateId;
    this.writeLock = writeLock;
  }

  public async execute(
    payload: IUnitTakePayloadDto,
  ): Promise<IProcessResponse<IUnitTakeResultDto>> {
    const forbidden = forbiddenForRole<IUnitTakeResultDto>(
      payload.identity,
      TOOL_NAME,
      TOOL_ROLES[TOOL_NAME],
    );
    if (forbidden) return forbidden;

    try {
      return await this.writeLock.run(async () => {
        const leaseSeconds = payload.lease_seconds ?? DEFAULT_LEASE_SECONDS;
        const now = new Date();
        const nowIso = now.toISOString();
        const expiresAt = new Date(now.getTime() + leaseSeconds * 1000).toISOString();

        this.unitRepository.releaseExpiredLeases(nowIso);

        for (let attempt = 0; attempt < 5; attempt += 1) {
          const nextUnitId = this.unitRepository.findNextPendingUnitId(payload.project ?? null);
          if (!nextUnitId) {
            return {
              status: EProcessStatus.SUCCESS,
              message: 'No pending units',
              data: { lease_token: null, expires_at: null, unit: null },
            };
          }

          const leaseToken = this.generateId();
          const claimed = this.unitRepository.claimUnit(
            nextUnitId,
            leaseToken,
            payload.identity.id,
            expiresAt,
            nowIso,
          );
          if (!claimed) continue;

          const unit = this.unitRepository.findUnitById(nextUnitId);
          if (!unit) continue;
          const project = unit.projectId ? this.projectRepository.findById(unit.projectId) : null;
          const records = this.unitRepository.listUnitRecordsForTake(unit.id).map((entry) => ({
            uid: entry.uid,
            ...(entry.record as unknown as Record<string, unknown>),
          }));

          this.logger.event('info', 'unit.taken', {
            unit_id: unit.id,
            expires_at: expiresAt,
            actor: payload.identity.id,
          });

          return {
            status: EProcessStatus.SUCCESS,
            message: 'Unit leased',
            data: {
              lease_token: leaseToken,
              expires_at: expiresAt,
              unit: {
                id: unit.id,
                project: project ?? null,
                records,
              },
            },
          };
        }

        return {
          status: EProcessStatus.SUCCESS,
          message: 'No pending units',
          data: { lease_token: null, expires_at: null, unit: null },
        };
      });
    } catch (error) {
      logUseCaseError(this.logger, 'unit_take', error);
      return internalErrorResponse();
    }
  }
}
