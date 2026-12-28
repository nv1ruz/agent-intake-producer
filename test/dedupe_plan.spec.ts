import { describe, expect, it } from 'vitest';
import type { ICandidateEntity } from '../src/app/intake/domain/entities/index.js';
import type { ICandidateWithContentHash } from '../src/app/intake/domain/repositories/index.js';
import { DedupeCandidatesService } from '../src/app/intake/domain/services/index.js';

function candidate(id: string, status: ICandidateEntity['status']): ICandidateWithContentHash {
  return {
    candidate: {
      id,
      projectId: 'p1',
      dedupeKey: 'same complaint',
      status,
      receiptId: `rcpt-${id}`,
      statement: 'Same complaint',
      claimClass: 'bug',
      createdAt: '2026-03-09T00:00:00Z',
      updatedAt: '2026-03-09T00:00:00Z',
    },
    contentHash: `hash-${id}`,
  };
}

function service(): DedupeCandidatesService {
  let next = 0;
  return new DedupeCandidatesService(() => {
    next += 1;
    return `gen-${next}`;
  });
}

const base = {
  dedupeKey: 'same complaint',
  evidenceKeys: ['k1'],
};

describe('DedupeCandidatesService', () => {
  it('turns a mention of an open candidate into a duplicate pointing at it', () => {
    const plan = service().plan({
      ...base,
      open: candidate('c-open', 'open'),
      decided: null,
      decidedEvidenceKeys: [],
    });
    expect(plan).toEqual({
      mode: 'duplicate',
      dedupeKey: 'same complaint',
      candidateId: 'c-open',
      referenceReceiptId: 'rcpt-c-open',
      referenceContentHash: 'hash-c-open',
      evidenceKeys: ['k1'],
      insertCandidate: false,
    });
  });

  it('opens a new candidate when nothing matching exists', () => {
    const plan = service().plan({ ...base, open: null, decided: null, decidedEvidenceKeys: [] });
    expect(plan).toEqual({
      mode: 'new',
      dedupeKey: 'same complaint',
      candidateId: 'gen-1',
      referenceReceiptId: null,
      referenceContentHash: null,
      evidenceKeys: ['k1'],
      insertCandidate: true,
    });
  });

  it('keeps an accepted candidate closed even with unseen evidence', () => {
    const plan = service().plan({
      dedupeKey: 'same complaint',
      evidenceKeys: ['k1', 'k-new'],
      open: null,
      decided: candidate('c-acc', 'accepted'),
      decidedEvidenceKeys: ['k1'],
    });
    expect(plan).toEqual({
      mode: 'duplicate',
      dedupeKey: 'same complaint',
      candidateId: 'c-acc',
      referenceReceiptId: 'rcpt-c-acc',
      referenceContentHash: 'hash-c-acc',
      evidenceKeys: ['k1', 'k-new'],
      insertCandidate: false,
    });
  });

  it('reopens a dismissed candidate only when the evidence source is unseen', () => {
    const plan = service().plan({
      dedupeKey: 'same complaint',
      evidenceKeys: ['k1', 'k-new'],
      open: null,
      decided: candidate('c-dis', 'dismissed'),
      decidedEvidenceKeys: ['k1'],
    });
    expect(plan).toEqual({
      mode: 'reopen',
      dedupeKey: 'same complaint',
      candidateId: 'gen-1',
      referenceReceiptId: 'rcpt-c-dis',
      referenceContentHash: 'hash-c-dis',
      evidenceKeys: ['k1', 'k-new'],
      insertCandidate: true,
    });
  });

  it('treats a dismissed candidate mentioned again with known evidence as a duplicate', () => {
    const plan = service().plan({
      dedupeKey: 'same complaint',
      evidenceKeys: ['k1'],
      open: null,
      decided: candidate('c-dis', 'dismissed'),
      decidedEvidenceKeys: ['k1'],
    });
    expect(plan.mode).toBe('duplicate');
    expect(plan.candidateId).toBe('c-dis');
    expect(plan.insertCandidate).toBe(false);
  });

  it('collapses a repeated mention inside one submission onto the first planned candidate', () => {
    const svc = service();
    const first = svc.plan({ ...base, open: null, decided: null, decidedEvidenceKeys: [] });
    const second = svc.joinEarlier(
      svc.plan({ ...base, open: null, decided: null, decidedEvidenceKeys: [] }),
      { candidateId: first.candidateId, receiptId: 'rcpt-first' },
    );
    expect(second).toEqual({
      mode: 'duplicate',
      dedupeKey: 'same complaint',
      candidateId: first.candidateId,
      referenceReceiptId: 'rcpt-first',
      referenceContentHash: null,
      evidenceKeys: ['k1'],
      insertCandidate: false,
    });
    const alreadyDuplicate = svc.plan({
      ...base,
      open: candidate('c-open', 'open'),
      decided: null,
      decidedEvidenceKeys: [],
    });
    expect(svc.joinEarlier(alreadyDuplicate, { candidateId: 'x', receiptId: 'y' })).toBe(
      alreadyDuplicate,
    );
  });
});
