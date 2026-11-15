-- Per-user state of the scheduled job (src/lib/server/jobs/tick.ts): who was served last and which kinds of work
-- are known to be finished. A user with a token and no row is treated as all defaults.
CREATE TABLE job_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  served_at TEXT NOT NULL DEFAULT '',
  enrich_done INTEGER NOT NULL DEFAULT 0,
  snap_day TEXT NOT NULL DEFAULT '',
  unpriced_done INTEGER NOT NULL DEFAULT 0,
  stale_day TEXT NOT NULL DEFAULT '',
  auth_failed_at TEXT
);
