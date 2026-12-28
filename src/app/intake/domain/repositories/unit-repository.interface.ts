import type {
  ILeasedUnitEntity,
  IUnitRecordEntryEntity,
  IUnitRecordWithUidEntity,
  UnitStatus,
} from '../entities/index.js';

/**
 * Unidades de trabajo y sus leases.
 *
 * `claimUnit` es un compare-and-set sobre `status = 'pending'` (false si otro
 * worker ganó); `releaseExpiredLeases` devuelve al pool las unidades cuyo
 * lease venció; `completeUnit` exige el mismo `leaseToken` con el que se tomó.
 */
export interface IUnitRepository {
  releaseExpiredLeases(nowIso: string): void;
  findNextPendingUnitId(project: string | null): string | null;
  claimUnit(
    unitId: string,
    leaseToken: string,
    leasedBy: string,
    expiresAt: string,
    nowIso: string,
  ): boolean;
  findUnitById(unitId: string): { id: string; projectId: string | null } | null;
  listUnitRecordsForTake(unitId: string): IUnitRecordWithUidEntity[];
  findLeasedUnitByToken(leaseToken: string): ILeasedUnitEntity | null;
  listUnitRecordEntries(unitId: string): IUnitRecordEntryEntity[];
  completeUnit(unitId: string, leaseToken: string, updatedAt: string): boolean;
  countByStatus(status: UnitStatus): number;
}
