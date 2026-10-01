CREATE TABLE IF NOT EXISTS extension_update_notice (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  drive_url TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  published_by TEXT NOT NULL,
  published_at INTEGER NOT NULL
);
