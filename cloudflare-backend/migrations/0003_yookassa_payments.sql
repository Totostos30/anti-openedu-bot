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
