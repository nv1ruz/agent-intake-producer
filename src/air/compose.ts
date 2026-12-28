import { randomUUID } from 'node:crypto';
import {
  type AgentIntakeActor,
  type AgentIntakeClaimClass,
  type AgentIntakeEvidence,
  type AgentIntakeExternalReference,
  type AgentIntakeFeedCommitment,
  type AgentIntakeFinding,
  type AgentIntakeReceipt,
  type AgentIntakeVerificationCheck,
  type AirFeedRecord,
  highestSupportedAgentIntakeClaimLevel,
} from '@nv1ruz/agent-intake-receipt';

export const REF_CHECKER_ACTOR: AgentIntakeActor = { type: 'service', id: 'service:ref-checker' };

export interface FindingRefCheck {
  passed: boolean;
  version: string;
  method: string;
}

export interface UnitRecordEntry {
  uid: string;
  record: AirFeedRecord;
  feedCommitment: AgentIntakeFeedCommitment;
}

export interface ClaimDraft {
  statement: string;
  className: AgentIntakeClaimClass;
  verdict: 'located' | 'absent' | 'unclear';
  findings: Array<{ ref: AgentIntakeExternalReference; note: string; symbol?: string }>;
  missing: string[];
  citations: Array<{ entry: UnitRecordEntry; excerpt: string }>;
}

export interface NoiseDraft {
  statement: string;
  className: AgentIntakeClaimClass;
  summary: string;
}

export interface ComposeParams {
  receiptId?: string;
  actor: AgentIntakeActor;
  unitId: string;
  unitRecords: UnitRecordEntry[];
  startedAt: string;
  issuedAt: string;
}

const AUTHORITY_ACTIONS = ['read_sources', 'read_repository', 'propose_work_item'];
const TITLE_MAX = 512;
const MAX_SAFE_INTEGER = 9007199254740991;

function refKey(ref: AgentIntakeExternalReference): string {
  return `${ref.system}\u0000${ref.type}\u0000${ref.id}`;
}

function distinctRefs(records: readonly UnitRecordEntry[]): AgentIntakeExternalReference[] {
  const seen = new Set<string>();
  const refs: AgentIntakeExternalReference[] = [];
  for (const entry of records) {
    const ref = entry.record.container ?? entry.record.source;
    const key = refKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push({
      system: ref.system,
      type: ref.type,
      id: ref.id,
      ...(ref.uri ? { uri: ref.uri } : {}),
    });
  }
  return refs;
}

function distinctCommitments(records: readonly UnitRecordEntry[]): AgentIntakeFeedCommitment[] {
  const seen = new Set<string>();
  const commitments: AgentIntakeFeedCommitment[] = [];
  for (const entry of records) {
    if (seen.has(entry.feedCommitment.feed_id)) continue;
    seen.add(entry.feedCommitment.feed_id);
    commitments.push(entry.feedCommitment);
  }
  return commitments;
}

function scopeOf(records: readonly UnitRecordEntry[]) {
  const times = records.map((entry) => Date.parse(entry.record.occurred_at));
  return {
    sources: distinctRefs(records),
    window: {
      from: new Date(Math.min(...times)).toISOString(),
      to: new Date(Math.max(...times)).toISOString(),
    },
  };
}

function timestamps(startedAt: string, issuedAt: string) {
  const duration = Date.parse(issuedAt) - Date.parse(startedAt);
  return {
    started_at: startedAt,
    completed_at: issuedAt,
    issued_at: issuedAt,
    duration_ms: Math.min(MAX_SAFE_INTEGER, Math.max(0, Math.round(duration))),
  };
}

function citedEvidence(
  citations: ReadonlyArray<{ entry: UnitRecordEntry; excerpt: string }>,
): AgentIntakeEvidence[] {
  return citations.map(({ entry, excerpt }, index) => {
    const { record } = entry;
    const author = record.author;
    return {
      id: `ev-${index + 1}`,
      kind: record.kind ?? 'source_record',
      origin: author?.type === 'human' ? 'human_attestation' : 'system_of_record',
      summary: `Feed record ${record.id} from ${record.source.system}`,
      ref: record.source,
      excerpt,
      ...(author
        ? {
            author: {
              type: author.type,
              id: author.id,
              ...(author.display_name ? { display_name: author.display_name } : {}),
            },
          }
        : {}),
      observed_at: record.occurred_at,
    };
  });
}

function baseReceipt(params: ComposeParams) {
  return {
    schema_version: 'agent-intake-receipt/v1.0' as const,
    receipt_id: params.receiptId ?? `rcpt-${randomUUID()}`,
    intent: {
      summary: `Intake extraction for unit ${params.unitId}.`,
      scope: scopeOf(params.unitRecords),
    },
    actor: params.actor,
    authority: {
      mode: 'delegated' as const,
      status: 'granted' as const,
      scope: {
        actions: AUTHORITY_ACTIONS,
        resources: distinctRefs(params.unitRecords),
      },
    },
    actions: [],
    cost: { currency: 'USD', total: 0 },
    human_interventions: [],
    timestamps: timestamps(params.startedAt, params.issuedAt),
  };
}

export function composeClaimReceipt(
  params: ComposeParams & { draft: ClaimDraft; refChecks?: Array<FindingRefCheck | null> },
): AgentIntakeReceipt {
  const { draft } = params;
  const evidence: AgentIntakeEvidence[] = [...citedEvidence(draft.citations)];
  const citedRecords = draft.citations.map((citation) => citation.entry);

  const findings: AgentIntakeFinding[] = [];
  const checks: AgentIntakeVerificationCheck[] = [];
  draft.findings.forEach((finding, index) => {
    const refCheck = params.refChecks?.[index] ?? null;
    let evidenceId: string | undefined;
    if (refCheck?.passed) {
      evidenceId = `ev-ref-${index + 1}`;
      evidence.push({
        id: evidenceId,
        kind: 'code_reference',
        origin: 'system_of_record',
        summary: `Referenced ${finding.ref.type} ${finding.ref.id} exists at ${refCheck.version}.`,
        ref: { ...finding.ref, version: refCheck.version },
        observed_at: params.issuedAt,
      });
    }
    findings.push({
      ref: finding.ref,
      note: finding.note,
      ...(finding.symbol ? { symbol: finding.symbol } : {}),
      ...(evidenceId ? { evidence_ids: [evidenceId] } : {}),
    });
    if (refCheck) {
      checks.push({
        id: `chk-ref-${index + 1}`,
        name: 'finding_ref_exists',
        status: refCheck.passed ? 'passed' : 'failed',
        method: refCheck.method,
        evidence_ids: evidenceId ? [evidenceId] : [],
        verifier: { actor: REF_CHECKER_ACTOR, evidence_source: 'system_of_record' },
      });
    }
  });

  const evidenceIds = evidence.map((item) => item.id);
  const passedChecks = checks.filter((check) => check.status === 'passed').length;
  const failedChecks = checks.filter((check) => check.status === 'failed').length;
  const verificationStatus =
    checks.length === 0
      ? 'unverified'
      : failedChecks === 0
        ? 'passed'
        : passedChecks > 0
          ? 'partial'
          : 'failed';

  const receipt: AgentIntakeReceipt = {
    ...baseReceipt(params),
    claim: {
      statement: draft.statement,
      class: draft.className,
      evidence_ids: evidenceIds,
    },
    evidence,
    investigation: {
      verdict: draft.verdict,
      findings,
      related: [],
    },
    outcome: {
      disposition: 'candidate',
      summary: `Candidate proposed by intake from unit ${params.unitId}.`,
      candidate: {
        title: draft.statement.slice(0, TITLE_MAX),
        summary: draft.statement,
        ...(draft.missing.length > 0 ? { missing: draft.missing } : {}),
      },
      ...(draft.missing.length > 0 ? { missing: draft.missing } : {}),
    },
    verification: {
      status: verificationStatus,
      method:
        checks.length === 0
          ? 'Evidence is cited verbatim from the committed feed batch; no independent check has been recorded.'
          : 'Referenced git paths were checked against the cited commits by the ref checker service.',
      checks,
      evidence_ids: evidenceIds,
      ...(checks.length > 0 ? { verified_at: params.issuedAt } : {}),
    },
    lineage: {
      parent_receipt_refs: [],
      references: [],
      feed_commitments: distinctCommitments(citedRecords),
    },
  };

  receipt.outcome.claim_level = highestSupportedAgentIntakeClaimLevel(receipt);
  return receipt;
}

export function composeNoiseReceipt(
  params: ComposeParams & { draft: NoiseDraft },
): AgentIntakeReceipt {
  const { draft } = params;
  const evidence = citedEvidence(
    params.unitRecords.map((entry) => ({ entry, excerpt: entry.record.text })),
  );
  const evidenceIds = evidence.map((item) => item.id);

  return {
    ...baseReceipt(params),
    claim: {
      statement: draft.statement,
      class: draft.className,
      evidence_ids: evidenceIds,
    },
    evidence,
    investigation: {
      verdict: 'unclear',
      summary: 'Not investigated: the unit was classified as noise.',
      findings: [],
      related: [],
    },
    outcome: {
      disposition: 'noise',
      summary: draft.summary,
    },
    verification: {
      status: 'unverified',
      method: 'No checks are performed for noise dispositions.',
      checks: [],
      evidence_ids: evidenceIds,
    },
    lineage: {
      parent_receipt_refs: [],
      references: [],
      feed_commitments: distinctCommitments(params.unitRecords),
    },
  };
}
