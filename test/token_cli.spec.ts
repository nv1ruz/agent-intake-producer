import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../src/app/intake/infrastructure/driving-adapters/cli/token.cli.js';

describe('token CLI argument validation', () => {
  const previousStore = process.env.PRODUCER_STORE;

  beforeEach(() => {
    process.env.PRODUCER_STORE = join(mkdtempSync(join(tmpdir(), 'token-cli-')), 'store.sqlite');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (previousStore === undefined) delete process.env.PRODUCER_STORE;
    else process.env.PRODUCER_STORE = previousStore;
  });

  it('rejects an unknown identity type with a usage error instead of a store error', () => {
    const code = main(['issue', '--id', 'a1', '--type', 'robot', '--role', 'worker']);
    expect(code).toBe(64);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('--type <agent|human>'));
    if (process.env.PRODUCER_STORE) expect(existsSync(process.env.PRODUCER_STORE)).toBe(false);
  });

  it('rejects an unknown role with a usage error', () => {
    const code = main(['issue', '--id', 'a1', '--type', 'agent', '--role', 'admin']);
    expect(code).toBe(64);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('--role <ingest|worker'));
    if (process.env.PRODUCER_STORE) expect(existsSync(process.env.PRODUCER_STORE)).toBe(false);
  });

  it('rejects an unknown flag with a usage error before touching the store', () => {
    const code = main([
      'issue',
      '--id',
      'a1',
      '--type',
      'agent',
      '--role',
      'worker',
      '--bogus',
      'x',
    ]);
    expect(code).toBe(64);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('unknown flag: --bogus'));
    if (process.env.PRODUCER_STORE) expect(existsSync(process.env.PRODUCER_STORE)).toBe(false);
  });

  it('rejects the internal service identity without creating the store', () => {
    const code = main(['issue', '--id', 'svc', '--type', 'service', '--role', 'worker']);
    expect(code).toBe(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('service identities'));
    if (process.env.PRODUCER_STORE) expect(existsSync(process.env.PRODUCER_STORE)).toBe(false);
  });
});
