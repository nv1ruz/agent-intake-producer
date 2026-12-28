import {
  type AirFeedDocument,
  type AirFeedRecord,
  computeAgentIntakeFeedCommitmentRoot,
} from '@nv1ruz/agent-intake-receipt';
import {
  validateAirFeedDocument,
  validateAirFeedRecord,
  verifyAirFeedCommitment,
} from '@nv1ruz/agent-intake-receipt/feed';
import {
  EProcessStatus,
  type IProcessIssue,
  type IProcessResponse,
} from '../../../../common/interfaces/index.js';
import type { IFeedIngestPayloadDto, IFeedIngestResultDto } from '../../domain/dtos/index.js';
import type {
  IFeedBatchEntity,
  IFeedRecordEntity,
  ISegmentRecordEntity,
  IUnitEntity,
} from '../../domain/entities/index.js';
import type { IFeedRepository } from '../../domain/repositories/index.js';
import type { SegmentRecordsService } from '../../domain/services/index.js';
import type { ILogger } from '../../domain/services/logger.interface.js';
import type { IUnitOfWork } from '../../domain/services/unit-of-work.interface.js';
import {
  forbiddenForRole,
  internalErrorResponse,
  invalidFromIssues,
  invalidResponse,
  logUseCaseError,
} from '../process-response.utility.js';
import { withWriteLock } from '../write-lock.js';

const TOOL_NAME = 'feed_ingest';
const ALLOWED_ROLES = ['ingest'] as const;

// Clave en memoria para deduplicar dentro de la misma llamada; no se persiste.
function sourceKey(record: AirFeedRecord): string {
  return `${record.source.system}\u0000${record.source.type}\u0000${record.source.id}`;
}

/**
 * Ingesta de records de un canal: valida contra `air-feed/v1`, arma un batch
 * con su commitment Merkle y crea las unidades.
 *
 * Es idempotente por identidad de origen (`source.system/type/id`): reintentos
 * no crean batches ni records nuevos. Todo el camino de escritura corre bajo
 * `withWriteLock` porque el hashing/commitment es async y el chequeo de
 * duplicados no puede intercalarse con otra ingesta.
 */
export class IngestFeedUseCase {
  private readonly feedRepository: IFeedRepository;
  private readonly segmentRecords: SegmentRecordsService;
  private readonly logger: ILogger;
  private readonly generateId: () => string;
  private readonly unitOfWork: IUnitOfWork;

  constructor(
    feedRepository: IFeedRepository,
    segmentRecords: SegmentRecordsService,
    logger: ILogger,
    generateId: () => string,
    unitOfWork: IUnitOfWork,
  ) {
    this.feedRepository = feedRepository;
    this.segmentRecords = segmentRecords;
    this.logger = logger;
    this.generateId = generateId;
    this.unitOfWork = unitOfWork;
  }

  public async execute(
    payload: IFeedIngestPayloadDto,
  ): Promise<IProcessResponse<IFeedIngestResultDto>> {
    const forbidden = forbiddenForRole<IFeedIngestResultDto>(
      payload.identity,
      TOOL_NAME,
      ALLOWED_ROLES,
    );
    if (forbidden) return forbidden;

    try {
      return await withWriteLock(async () => {
        const issues: IProcessIssue[] = [];
        const validRecords: AirFeedRecord[] = [];
        payload.records.forEach((record, index) => {
          const validation = validateAirFeedRecord(record);
          if (validation.ok) {
            validRecords.push(validation.record);
            return;
          }
          for (const issue of validation.issues) {
            issues.push({
              code: issue.code,
              message: issue.message,
              path: `/records/${index}${issue.path}`,
            });
          }
        });
        if (issues.length > 0) {
          return invalidFromIssues(issues, 'Invalid feed records');
        }

        const seenInCall = new Set<string>();
        const fresh: AirFeedRecord[] = [];
        let duplicated = 0;
        for (const record of validRecords) {
          const key = sourceKey(record);
          const alreadyStored = this.feedRepository.hasRecord(record.source);
          if (seenInCall.has(key) || alreadyStored) {
            duplicated += 1;
            continue;
          }
          seenInCall.add(key);
          fresh.push(record);
        }

        if (fresh.length === 0) {
          return {
            status: EProcessStatus.SUCCESS,
            message: 'Feed already ingested',
            data: {
              batch_id: null,
              feed_id: null,
              root: null,
              record_count: 0,
              accepted: 0,
              duplicated,
            },
          };
        }

        const times = fresh.map((record) => Date.parse(record.occurred_at));
        if (times.some((time) => Number.isNaN(time))) {
          return invalidFromIssues(
            [
              {
                code: 'feed.occurred_at',
                message: 'occurred_at is not a valid timestamp',
                path: '/records',
              },
            ],
            'occurred_at is not a valid timestamp',
          );
        }
        const minTime = Math.min(...times);
        const maxTime = Math.max(...times);

        const batchId = this.generateId();
        const feedId = `${payload.source.system}:${payload.source.id}:${batchId}`;
        const root = await computeAgentIntakeFeedCommitmentRoot(fresh);
        const document: AirFeedDocument = {
          schema_version: 'air-feed/v1',
          feed_id: feedId,
          source: payload.source,
          ...(payload.scope ? { scope: payload.scope } : {}),
          window: {
            from: new Date(minTime).toISOString(),
            to: new Date(maxTime).toISOString(),
          },
          records: fresh,
          record_count: fresh.length,
          commitment: { algorithm: 'sha256', root, construction: 'air-feed-merkle/v1' },
        };

        const documentValidation = validateAirFeedDocument(document);
        if (!documentValidation.ok) {
          return invalidFromIssues(
            documentValidation.issues.map((issue) => ({
              code: issue.code,
              message: issue.message,
              path: issue.path,
            })),
            'Invalid feed document',
          );
        }
        const commitmentValid = await verifyAirFeedCommitment(document);
        if (!commitmentValid) {
          return invalidResponse(
            'feed.commitment_mismatch',
            'recomputed feed commitment root does not match the document commitment',
          );
        }

        const now = new Date().toISOString();
        const segments: ISegmentRecordEntity[] = [];
        const recordEntities: IFeedRecordEntity[] = [];
        for (const record of fresh) {
          const uid = this.generateId();
          recordEntities.push({
            uid,
            recordId: record.id,
            sourceSystem: record.source.system,
            sourceType: record.source.type,
            sourceId: record.source.id,
            containerSystem: record.container?.system ?? null,
            containerType: record.container?.type ?? null,
            containerId: record.container?.id ?? null,
            occurredAt: record.occurred_at,
            text: record.text,
            record,
            createdAt: now,
          });
          segments.push({ uid, record, projectId: payload.scope?.project?.id ?? null });
        }

        const unitEntities: IUnitEntity[] = this.segmentRecords.segment(segments).map((unit) => ({
          id: unit.id,
          projectId: unit.projectId,
          containerKey: unit.containerKey,
          records: unit.records.map((entry) => ({ uid: entry.uid })),
        }));
        const batch: IFeedBatchEntity = {
          id: batchId,
          feedId,
          source: payload.source,
          scope: payload.scope ?? null,
          window: document.window,
          recordCount: fresh.length,
          root,
          document,
          createdAt: now,
        };

        // Batch, records y unidades se escriben en una sola transacción.
        this.unitOfWork.run(() => {
          this.feedRepository.saveBatch(batch, recordEntities, unitEntities);
        });

        this.logger.event('info', 'feed.ingested', {
          batch_id: batchId,
          feed_id: feedId,
          accepted: fresh.length,
          duplicated,
          actor: payload.identity.id,
        });

        return {
          status: EProcessStatus.SUCCESS,
          message: 'Feed ingested',
          data: {
            batch_id: batchId,
            feed_id: feedId,
            root,
            record_count: fresh.length,
            accepted: fresh.length,
            duplicated,
          },
        };
      });
    } catch (error) {
      logUseCaseError(this.logger, 'feed_ingest', error);
      return internalErrorResponse();
    }
  }
}
