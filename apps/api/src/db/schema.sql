-- audit-control-plane schema v1 (Tier 2 SPEC 5.1 + owner decision 3). Applied by migrate.ts.
CREATE TABLE IF NOT EXISTS schema_version (version INT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS audit_streams (
  stream_id         TEXT PRIMARY KEY,
  parent_stream_id  TEXT NULL REFERENCES audit_streams (stream_id),
  head_seq_id       BIGINT NOT NULL CHECK (head_seq_id >= -1),
  head_hash         CHAR(64) NOT NULL,
  last_monotonic_ns BIGINT NULL,
  breaker_state     TEXT NOT NULL CHECK (breaker_state IN ('NORMAL', 'DEGRADED', 'TRIPPED', 'RECOVERY_PENDING')),
  tripped_seq_id    BIGINT NULL,
  integrity_status  TEXT NOT NULL CHECK (integrity_status IN ('UNCHECKED', 'HEALTHY', 'TAMPER_DETECTED')),
  last_verified_at  TIMESTAMPTZ NULL
);

CREATE TABLE IF NOT EXISTS audit_entries (
  stream_id     TEXT NOT NULL REFERENCES audit_streams (stream_id),
  seq_id        BIGINT NOT NULL CHECK (seq_id >= 0),
  raw_line      BYTEA NOT NULL,
  prev_hash     CHAR(64) NOT NULL,
  entry_hash    CHAR(64) NOT NULL,
  monotonic_ns  BIGINT NOT NULL,
  wall_utc      TEXT NULL,
  event_kind    TEXT NULL,
  ingested_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stream_id, seq_id)
);

CREATE TABLE IF NOT EXISTS recovery_approvals (
  id             TEXT PRIMARY KEY,
  stream_id      TEXT NOT NULL REFERENCES audit_streams (stream_id),
  tripped_seq_id BIGINT NOT NULL,
  operator_id    TEXT NOT NULL CHECK (operator_id <> ''),
  reason         TEXT NOT NULL CHECK (reason <> ''),
  approved_at    TIMESTAMPTZ NOT NULL
);

INSERT INTO schema_version (version) VALUES (1) ON CONFLICT DO NOTHING;
