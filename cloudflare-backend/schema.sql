PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  telegram_id TEXT PRIMARY KEY,
  telegram_username TEXT,
  telegram_username_checked_at INTEGER,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'paid')),
  paid_until INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admins (
  telegram_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO admins (telegram_id, created_at)
VALUES ('7535117543', unixepoch());

CREATE TABLE IF NOT EXISTS blocked_users (
  telegram_id TEXT PRIMARY KEY,
  blocked_by TEXT NOT NULL,
  blocked_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blocked_users_blocked_at
  ON blocked_users (blocked_at);

CREATE TABLE IF NOT EXISTS login_requests (
  request_id TEXT PRIMARY KEY,
  poll_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  telegram_id TEXT,
  linked_at INTEGER,
  consumed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_login_requests_expires_at
  ON login_requests (expires_at);

CREATE TABLE IF NOT EXISTS telegram_updates (
  update_id INTEGER PRIMARY KEY,
  processed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_orders (
  order_id TEXT PRIMARY KEY,
  telegram_id TEXT NOT NULL,
  provider_payment_id TEXT UNIQUE,
  amount_rub TEXT NOT NULL,
  period_days INTEGER NOT NULL CHECK (period_days BETWEEN 1 AND 3650),
  confirmation_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'succeeded', 'canceled', 'failed')),
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  entitlement_applied_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_payment_orders_user_status_created
  ON payment_orders (telegram_id, status, created_at);

CREATE TABLE IF NOT EXISTS purchase_sessions (
  telegram_id TEXT PRIMARY KEY,
  stage TEXT NOT NULL CHECK (stage IN ('product', 'confirm')),
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purchase_sessions_expires_at
  ON purchase_sessions (expires_at);

CREATE TABLE IF NOT EXISTS extension_update_notice (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  drive_url TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  published_by TEXT NOT NULL,
  published_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS extension_release (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  file_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  version TEXT,
  published_by TEXT NOT NULL,
  published_at INTEGER NOT NULL
);
