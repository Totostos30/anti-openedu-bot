CREATE TABLE IF NOT EXISTS admins (
  telegram_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO admins (telegram_id, created_at)
VALUES ('2014907832', unixepoch());
