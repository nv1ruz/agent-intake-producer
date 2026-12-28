import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface GeneratedKey {
  key_id: string;
  key_file: string;
  public_key: string;
}

export function generateSigningKey(outPath: string, keyId = 'producer-1'): GeneratedKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, pem, { mode: 0o600 });
  chmodSync(outPath, 0o600);

  const spki = publicKey.export({ format: 'der', type: 'spki' });
  const raw = spki.subarray(spki.length - 32);
  return {
    key_id: keyId,
    key_file: outPath,
    public_key: Buffer.from(raw).toString('base64url'),
  };
}

function parseFlags(args: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith('--') || value === undefined) {
      throw new Error(`invalid argument: ${key ?? ''}`);
    }
    flags[key.slice(2)] = value;
  }
  return flags;
}

function main(argv: string[]): number {
  const flags = parseFlags(argv);
  const out = flags.out ?? 'store/signing.pem';
  const keyId = flags['key-id'] ?? 'producer-1';
  const generated = generateSigningKey(out, keyId);
  console.log(JSON.stringify(generated, null, 2));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
