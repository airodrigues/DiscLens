-- The scheduled job reaches release_prices only by its primary key (release_id, currency): EXPLAIN QUERY PLAN of every
-- selection in src/lib/server/jobs/tick.ts never uses this index, and it only costs writes.
DROP INDEX IF EXISTS idx_release_prices_checked_at;
