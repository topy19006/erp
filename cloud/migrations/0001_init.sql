-- سيرفر تراخيص ALLAM — الجداول الأساسية (D1 / SQLite)

CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  contact TEXT,
  note TEXT,
  edition TEXT NOT NULL DEFAULT 'standard',
  kind TEXT NOT NULL CHECK (kind IN ('trial', 'annual', 'perpetual')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
  issued_at TEXT NOT NULL,
  expires_at TEXT,
  grace_days INTEGER NOT NULL DEFAULT 7,
  max_devices INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses (status);
CREATE INDEX IF NOT EXISTS idx_licenses_expires ON licenses (expires_at);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  license_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  machine_name TEXT,
  app_version TEXT,
  activated_at TEXT NOT NULL,
  last_seen_at TEXT,
  deactivated_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_license_fp ON devices (license_id, fingerprint);
CREATE INDEX IF NOT EXISTS idx_devices_license ON devices (license_id);

CREATE TABLE IF NOT EXISTS api_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  license_id TEXT,
  fingerprint TEXT,
  ip TEXT,
  status INTEGER NOT NULL,
  reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_api_log_ts ON api_log (ts);
CREATE INDEX IF NOT EXISTS idx_api_log_license ON api_log (license_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
