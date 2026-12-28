import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateSigningKey } from '../src/app/intake/infrastructure/driving-adapters/cli/index.js';
import { loadSignerFromEnv } from '../src/app/intake/infrastructure/external-services/index.js';

describe('keygen', () => {
  it('writes a 0600 signing key that loads from the environment', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'producer-keygen-')), 'signing.pem');
    const generated = generateSigningKey(file, 'k1');

    expect(generated.public_key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);

    const signer = loadSignerFromEnv({ AIR_KEY_ID: 'k1', AIR_SIGNING_KEY_FILE: file });
    expect(signer.keyId).toBe('k1');
  });
});
