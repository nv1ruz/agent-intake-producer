import { DatabaseSync } from 'node:sqlite';

/** Handle del store sqlite: conexión abierta y cierre. */
export interface Store {
  db: DatabaseSync;
  close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  branch TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL,
  identity_type TEXT NOT NULL CHECK (identity_type IN ('agent', 'human', 'service')),
  role TEXT NOT NULL CHECK (role IN ('ingest', 'worker', 'human', 'reader')),
  label TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  feed_id TEXT NOT NULL UNIQUE,
  source_json TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  window_json TEXT,
  record_count INTEGER NOT NULL,
  root TEXT NOT NULL,
  document_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS records (
  uid TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batches(id),
  record_id TEXT NOT NULL,
  source_system TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  container_system TEXT,
  container_type TEXT,
  container_id TEXT,
  occurred_at TEXT NOT NULL,
  text TEXT NOT NULL,
  record_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (source_system, source_type, source_id)
);

CREATE TABLE IF NOT EXISTS units (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  container_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'leased', 'done')),
  lease_token TEXT,
  leased_by TEXT,
  lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS unit_records (
  unit_id TEXT NOT NULL REFERENCES units(id),
  record_uid TEXT NOT NULL REFERENCES records(uid),
  PRIMARY KEY (unit_id, record_uid)
);

CREATE TABLE IF NOT EXISTS receipts (
  receipt_id TEXT PRIMARY KEY,
  unit_id TEXT REFERENCES units(id),
  parent_receipt_id TEXT,
  candidate_id TEXT,
  dedupe_key TEXT,
  project_id TEXT,
  claim_level TEXT,
  content_hash TEXT,
  receipt_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS receipts_parent_idx ON receipts(parent_receipt_id);
CREATE INDEX IF NOT EXISTS receipts_candidate_idx ON receipts(candidate_id);
CREATE UNIQUE INDEX IF NOT EXISTS receipts_one_decision_uq ON receipts(parent_receipt_id) WHERE parent_receipt_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'dismissed', 'accepted')),
  receipt_id TEXT NOT NULL,
  statement TEXT NOT NULL,
  claim_class TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS candidates_key_idx ON candidates(dedupe_key, project_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS candidates_one_open_uq ON candidates(dedupe_key, coalesce(project_id, '')) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS candidate_evidence (
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  source_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, source_key)
);

CREATE TRIGGER IF NOT EXISTS receipts_no_update
BEFORE UPDATE ON receipts
BEGIN
  SELECT RAISE(ABORT, 'receipts are append-only');
END;

CREATE TRIGGER IF NOT EXISTS receipts_no_delete
BEFORE DELETE ON receipts
BEGIN
  SELECT RAISE(ABORT, 'receipts are append-only');
END;
`;

/**
 * Abre (o crea) el store sqlite del productor.
 *
 * WAL + un solo proceso escritor: toda escritura pasa por los repositorios bajo
 * el mismo MCP. El esquema es aditivo y se aplica al abrir. Los recibos son
 * append-only por trigger, hay índices únicos parciales para una sola decisión
 * por candidato y un solo candidato abierto por clave de dedupe, y las claves
 * de evidencia se guardan como JSON (SQLite trunca TEXT en NUL).
 */
export function openStore(path: string): Store {
  const db = new DatabaseSync(path);
  db.exec('pragma journal_mode = wal');
  db.exec('pragma foreign_keys = on');
  db.exec('pragma busy_timeout = 5000');
  db.exec(SCHEMA);
  return { db, close: () => db.close() };
}
