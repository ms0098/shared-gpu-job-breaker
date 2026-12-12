/** SQLite schema. Every table is created idempotently so restarts reuse existing data. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  seq  INTEGER PRIMARY KEY,
  at   INTEGER NOT NULL,
  kind TEXT    NOT NULL,
  ref  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS events_by_time ON events (at, seq);

CREATE TABLE IF NOT EXISTS jobs (
  id                TEXT PRIMARY KEY,
  idempotency_key   TEXT NOT NULL UNIQUE,
  team              TEXT NOT NULL,
  gpus              INTEGER NOT NULL,
  estimated_minutes REAL NOT NULL,
  actual_minutes    REAL,
  planned_outcome   TEXT,
  priority          TEXT NOT NULL,
  status            TEXT NOT NULL,
  submitted_at      INTEGER NOT NULL,
  first_started_at  INTEGER,
  started_at        INTEGER,
  ends_at           INTEGER,
  ended_at          INTEGER,
  node_id           TEXT,
  requeues          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS jobs_by_status ON jobs (status, submitted_at);

CREATE TABLE IF NOT EXISTS nodes (
  id            TEXT PRIMARY KEY,
  type          TEXT NOT NULL,
  gpus          INTEGER NOT NULL,
  interruptible INTEGER NOT NULL,
  status        TEXT NOT NULL,
  launched_at   INTEGER NOT NULL,
  ready_at      INTEGER,
  ended_at      INTEGER,
  owner_team    TEXT,
  idle_since    INTEGER
);
CREATE INDEX IF NOT EXISTS nodes_by_status ON nodes (status);

CREATE TABLE IF NOT EXISTS allocations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id     TEXT NOT NULL,
  node_id    TEXT NOT NULL,
  team       TEXT NOT NULL,
  gpus       INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at   INTEGER,
  end_reason TEXT
);
CREATE INDEX IF NOT EXISTS allocations_by_node ON allocations (node_id, ended_at);
CREATE INDEX IF NOT EXISTS allocations_by_job ON allocations (job_id);

CREATE TABLE IF NOT EXISTS provider_nodes (
  id                  TEXT PRIMARY KEY,
  type                TEXT NOT NULL,
  gpus                INTEGER NOT NULL,
  interruptible       INTEGER NOT NULL,
  rate_micro_per_hour INTEGER NOT NULL,
  status              TEXT NOT NULL,
  launched_at         INTEGER NOT NULL,
  ready_at            INTEGER,
  failed_at           INTEGER,
  reclaim_at          INTEGER,
  terminated_at       INTEGER
);

CREATE TABLE IF NOT EXISTS provider_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;
