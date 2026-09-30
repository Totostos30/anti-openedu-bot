CREATE TABLE IF NOT EXISTS blocked_users (
  telegram_id TEXT PRIMARY KEY,
  blocked_by TEXT NOT NULL,
  blocked_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blocked_users_blocked_at
  ON blocked_users (blocked_at);
