-- تجربة واحدة لكل جهاز: بصمة الجهاز هي المفتاح.
-- أول طلب بيسجّل التجربة ويطلع ترخيص موقّع، وأي طلب تاني بنفس البصمة بيترفض.
CREATE TABLE IF NOT EXISTS trial_grants (
  fingerprint TEXT PRIMARY KEY,
  license_id TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'tampered')),
  tamper_kind TEXT,
  tamper_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_trial_grants_license ON trial_grants (license_id);
CREATE INDEX IF NOT EXISTS idx_trial_grants_status ON trial_grants (status);
