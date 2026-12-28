import { mkdtempSync } from 'node:fs';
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
  });

  it('rejects an unknown role with a usage error', () => {
    const code = main(['issue', '--id', 'a1', '--type', 'agent', '--role', 'admin']);
    expect(code).toBe(64);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('--role <ingest|worker'));
  });
});
