CREATE TABLE IF NOT EXISTS sync_buckets (
  code TEXT PRIMARY KEY,
  words_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_updated_at ON sync_buckets(updated_at);

CREATE TABLE IF NOT EXISTS reminders (
  chat_id INTEGER PRIMARY KEY,
  hour_utc INTEGER NOT NULL,
  timezone_offset INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  streak INTEGER NOT NULL DEFAULT 0,
  due_count INTEGER NOT NULL DEFAULT 0,
  last_sent_date TEXT,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reminders_schedule ON reminders(enabled, hour_utc);
