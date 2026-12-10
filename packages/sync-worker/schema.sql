CREATE TABLE IF NOT EXISTS sync_buckets (
  code TEXT PRIMARY KEY,
  words_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_updated_at ON sync_buckets(updated_at);
