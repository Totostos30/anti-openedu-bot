CREATE TABLE IF NOT EXISTS extension_release (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  file_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  version TEXT,
  published_by TEXT NOT NULL,
  published_at INTEGER NOT NULL
);
