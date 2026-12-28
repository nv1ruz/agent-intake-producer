import { randomUUID } from 'node:crypto';
import type { IIntakeUseCases } from './application/index.js';
import {
  DecideCandidateUseCase,
  GetReceiptUseCase,
  GetStatusUseCase,
  IngestFeedUseCase,
  ListCandidatesUseCase,
  SubmitUnitUseCase,
  TakeUnitUseCase,
} from './application/index.js';
import type {
  ICandidateRepository,
  IFeedRepository,
  IProjectRepository,
  IReceiptRepository,
  ITokenRepository,
  IUnitRepository,
} from './domain/repositories/index.js';
import type {
  ILogger,
  IReceiptSigner,
  IRefChecker,
  NormalizeStatementService,
  ReceiptComposerService,
  SegmentRecordsService,
} from './domain/services/index.js';
import {
  NormalizeStatementService as NormalizeStatementServiceClass,
  ReceiptComposerService as ReceiptComposerServiceClass,
  SegmentRecordsService as SegmentRecordsServiceClass,
} from './domain/services/index.js';
import {
  GitRefChecker,
  JsonLoggerService,
  TokenManagerService,
} from './infrastructure/external-services/index.js';
import {
  CandidateSqliteRepository,
  FeedSqliteRepository,
  ProjectSqliteRepository,
  ReceiptSqliteRepository,
  SqliteUnitOfWork,
  type Store,
  TokenSqliteRepository,
  UnitSqliteRepository,
} from './infrastructure/repositories/sqlite/index.js';

/** Dependencias externas que necesita el módulo para arrancar. */
export interface IntakeModuleOptions {
  store: Store;
  signer?: IReceiptSigner;
}

/** Puertos de persistencia expuestos para configuración y pruebas. */
export interface IntakeModuleRepositories {
  feed: IFeedRepository;
  unit: IUnitRepository;
  receipt: IReceiptRepository;
  candidate: ICandidateRepository;
  project: IProjectRepository;
  token: ITokenRepository;
}

/** Servicios de dominio y adaptadores compartidos por los casos de uso. */
export interface IntakeModuleServices {
  segmentRecords: SegmentRecordsService;
  normalizeStatement: NormalizeStatementService;
  receiptComposer: ReceiptComposerService;
  refChecker: IRefChecker;
}

/** Módulo de intake cableado: casos de uso, token manager, logger y puertos. */
export interface IntakeModule {
  useCases: IIntakeUseCases;
  tokenManager: TokenManagerService;
  logger: ILogger;
  repositories: IntakeModuleRepositories;
  services: IntakeModuleServices;
}

function createUnconfiguredSigner(): IReceiptSigner {
  return {
    keyId: '',
    signer: { type: 'agent', id: 'unconfigured' },
    async sign() {
      throw new Error('receipt signer is not configured');
    },
  };
}

/**
 * Composition root del bounded context `intake`: instancia adaptadores sqlite,
 * servicios externos, logger y los casos de uso con sus dependencias explícitas.
 * El adaptador MCP y el bootstrap del proceso consumen este módulo.
 */
export function createIntakeModule(options: IntakeModuleOptions): IntakeModule {
  const { store } = options;
  const signer = options.signer ?? createUnconfiguredSigner();
  const generateId = () => randomUUID();

  const feedRepository = new FeedSqliteRepository(store);
  const unitRepository = new UnitSqliteRepository(store);
  const receiptRepository = new ReceiptSqliteRepository(store);
  const candidateRepository = new CandidateSqliteRepository(store);
  const projectRepository = new ProjectSqliteRepository(store);
  const tokenRepository = new TokenSqliteRepository(store);
  const unitOfWork = new SqliteUnitOfWork(store);

  const logger = new JsonLoggerService();
  const segmentRecords = new SegmentRecordsServiceClass(generateId);
  const normalizeStatement = new NormalizeStatementServiceClass();
  const receiptComposer = new ReceiptComposerServiceClass(generateId);
  const refChecker = new GitRefChecker();
  const tokenManager = new TokenManagerService(tokenRepository);

  const useCases: IIntakeUseCases = {
    ingestFeed: new IngestFeedUseCase(
      feedRepository,
      segmentRecords,
      logger,
      generateId,
      unitOfWork,
    ),
    takeUnit: new TakeUnitUseCase(unitRepository, projectRepository, logger, generateId),
    submitUnit: new SubmitUnitUseCase(
      unitRepository,
      projectRepository,
      receiptRepository,
      candidateRepository,
      receiptComposer,
      refChecker,
      signer,
      logger,
      normalizeStatement,
      generateId,
      unitOfWork,
    ),
    listCandidates: new ListCandidatesUseCase(candidateRepository, receiptRepository, logger),
    decideCandidate: new DecideCandidateUseCase(
      receiptRepository,
      candidateRepository,
      receiptComposer,
      signer,
      logger,
      unitOfWork,
    ),
    getReceipt: new GetReceiptUseCase(receiptRepository, logger),
    getStatus: new GetStatusUseCase(
      unitRepository,
      receiptRepository,
      candidateRepository,
      feedRepository,
      logger,
    ),
  };

  return {
    useCases,
    tokenManager,
    logger,
    repositories: {
      feed: feedRepository,
      unit: unitRepository,
      receipt: receiptRepository,
      candidate: candidateRepository,
      project: projectRepository,
      token: tokenRepository,
    },
    services: {
      segmentRecords,
      normalizeStatement,
      receiptComposer,
      refChecker,
    },
  };
}
