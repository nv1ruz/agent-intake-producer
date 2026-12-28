import { describe, expect, it, vi } from 'vitest';
import type { IIdentityEntity } from '../src/app/intake/domain/entities/index.js';
import {
  canUse,
  visibleTools,
} from '../src/app/intake/infrastructure/driving-adapters/mcp/tool-catalog.js';
import {
  fail,
  ok,
  runTool,
} from '../src/app/intake/infrastructure/driving-adapters/mcp/tool-handlers.js';

describe('tool catalog', () => {
  it('shows each role only its tools', () => {
    expect(visibleTools('ingest')).toEqual(['feed_ingest']);
    expect(visibleTools('worker')).toEqual(['unit_take', 'unit_submit']);
    expect(visibleTools('human')).toEqual([
      'candidate_list',
      'candidate_decide',
      'receipt_get',
      'status',
    ]);
    expect(visibleTools('reader')).toEqual(['candidate_list', 'receipt_get', 'status']);
  });

  it('denies tools outside the role', () => {
    expect(canUse('ingest', 'feed_ingest')).toBe(true);
    expect(canUse('ingest', 'candidate_decide')).toBe(false);
    expect(canUse('worker', 'feed_ingest')).toBe(false);
    expect(canUse('reader', 'candidate_decide')).toBe(false);
    expect(canUse('human', 'unit_submit')).toBe(false);
  });
});

describe('envelope', () => {
  it('wraps data and issues in the uniform shape', () => {
    expect(ok({ count: 2 })).toEqual({ ok: true, count: 2 });
    expect(fail({ code: 'schema.invalid', message: 'bad record' })).toEqual({
      ok: false,
      issues: [{ code: 'schema.invalid', message: 'bad record' }],
    });
  });

  it('runs a tool handler for an allowed role', async () => {
    const identity: IIdentityEntity = { id: 'w1', type: 'agent', role: 'worker' };
    const result = await runTool(identity, 'unit_take', () => ok({ unit: null }));
    expect(result).toEqual({ ok: true, unit: null });
  });

  it('rejects a tool outside the role without calling the handler', async () => {
    const identity: IIdentityEntity = { id: 'w1', type: 'agent', role: 'worker' };
    const handler = vi.fn(() => ok({}));
    const result = await runTool(identity, 'feed_ingest', handler);
    expect(handler).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: false,
      issues: [
        {
          code: 'auth.forbidden',
          message: "identity 'w1' with role 'worker' cannot call 'feed_ingest'",
        },
      ],
    });
  });

  it('turns an unexpected handler failure into an internal issue', async () => {
    const identity: IIdentityEntity = { id: 'i1', type: 'agent', role: 'ingest' };
    const result = await runTool(identity, 'feed_ingest', async () => {
      throw new Error('disk on fire');
    });
    expect(result).toEqual({
      ok: false,
      issues: [{ code: 'internal', message: 'disk on fire' }],
    });
  });
});
