-- Per-pair backoff for the scheduled price job: a failing (release, currency) is not retried before retry_after.
CREATE TABLE fetch_backoff (release_id INTEGER NOT NULL, currency TEXT NOT NULL, fail_count INTEGER NOT NULL,
  retry_after TEXT NOT NULL, PRIMARY KEY (release_id, currency));
CREATE INDEX idx_release_prices_checked_at ON release_prices(checked_at);
