-- The scheduled job prunes expired sessions, price snapshots older than 90 days and old backoff rows on every slow
-- tick. Without these indexes each of those DELETEs scans its whole table (EXPLAIN QUERY PLAN: SCAN), which on a
-- free D1 plan would burn the daily rows-read budget; with them an idle prune reads next to nothing.
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX idx_price_snapshots_day ON price_snapshots(day);
CREATE INDEX idx_fetch_backoff_retry_after ON fetch_backoff(retry_after);
