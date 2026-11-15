-- Discogs data now arrives from the browser, so every table it fills is owned by one user: one user can never change
-- a title, country or price another user sees. There is no production data, so the tables are dropped and recreated.
-- Prices have no currency column: they are always in the user's current currency (a currency change deletes them).
DROP TABLE IF EXISTS fetch_backoff;
DROP TABLE IF EXISTS price_snapshots;
DROP TABLE IF EXISTS release_prices;
DROP TABLE IF EXISTS releases;

CREATE TABLE releases (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id INTEGER NOT NULL,
  master_id INTEGER, title TEXT NOT NULL, artist TEXT NOT NULL, year INTEGER, country TEXT, format TEXT NOT NULL,
  format_text TEXT NOT NULL, genres TEXT NOT NULL, styles TEXT NOT NULL, label TEXT, thumb TEXT, enriched_at TEXT,
  search_text TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, id));
CREATE INDEX idx_releases_user_master ON releases(user_id, master_id);
CREATE INDEX idx_releases_user_enriched ON releases(user_id, enriched_at);

CREATE TABLE release_prices (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, release_id INTEGER NOT NULL,
  lowest_price REAL, num_for_sale INTEGER NOT NULL, checked_at TEXT NOT NULL, PRIMARY KEY (user_id, release_id));

CREATE TABLE price_snapshots (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, release_id INTEGER NOT NULL,
  day TEXT NOT NULL, lowest_price REAL, num_for_sale INTEGER NOT NULL, PRIMARY KEY (user_id, release_id, day));
CREATE INDEX idx_price_snapshots_day ON price_snapshots(day);

CREATE TABLE fetch_backoff (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, release_id INTEGER NOT NULL,
  fail_count INTEGER NOT NULL, retry_after TEXT NOT NULL, PRIMARY KEY (user_id, release_id));
CREATE INDEX idx_fetch_backoff_retry_after ON fetch_backoff(retry_after);
