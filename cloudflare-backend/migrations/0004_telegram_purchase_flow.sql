CREATE TABLE IF NOT EXISTS purchase_sessions (
  telegram_id TEXT PRIMARY KEY,
  stage TEXT NOT NULL CHECK (stage IN ('product', 'confirm')),
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purchase_sessions_expires_at
  ON purchase_sessions (expires_at);
