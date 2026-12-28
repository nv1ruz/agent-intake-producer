import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Resultado de `keygen`: id, archivo de la clave y pública base64url. */
export interface GeneratedKey {
  key_id: string;
  key_file: string;
  public_key: string;
}

/**
 * Genera la clave Ed25519 del productor: escribe la privada PKCS8 PEM con
 * permisos 0600 y devuelve la pública base64url (32 bytes) para `air-verify`.
 * Se rehúsa a pisar una clave existente salvo `force`: perderla invalida la
 * cadena de recibos ya firmados.
 */
export function generateSigningKey(
  outPath: string,
  keyId = 'producer-1',
  options: { force?: boolean } = {},
): GeneratedKey {
  if (existsSync(outPath) && !options.force) {
    throw new Error(
      `refusing to overwrite existing key file ${outPath}; pass --force to replace it`,
    );
  }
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

/** Punto de entrada del CLI `keygen`; devuelve el código de salida. */
export function main(argv: string[]): number {
  const force = argv.includes('--force');
  const flags = parseFlags(argv.filter((arg) => arg !== '--force'));
  const out = flags.out ?? 'store/signing.pem';
  const keyId = flags['key-id'] ?? 'producer-1';
  const generated = generateSigningKey(out, keyId, { force });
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
