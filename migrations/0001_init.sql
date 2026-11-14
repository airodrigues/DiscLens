CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',
  locale TEXT NOT NULL DEFAULT 'pt', token_enc TEXT, created_at TEXT NOT NULL, last_sync_at TEXT);
CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
CREATE TABLE releases (id INTEGER PRIMARY KEY, master_id INTEGER, title TEXT NOT NULL, artist TEXT NOT NULL, year INTEGER,
  country TEXT, format TEXT NOT NULL, format_text TEXT NOT NULL, genres TEXT NOT NULL, styles TEXT NOT NULL,
  label TEXT, thumb TEXT, enriched_at TEXT);
CREATE TABLE release_prices (release_id INTEGER NOT NULL, currency TEXT NOT NULL, lowest_price REAL, num_for_sale INTEGER NOT NULL,
  checked_at TEXT NOT NULL, PRIMARY KEY (release_id, currency));
CREATE TABLE price_snapshots (release_id INTEGER NOT NULL, currency TEXT NOT NULL, day TEXT NOT NULL, lowest_price REAL,
  num_for_sale INTEGER NOT NULL, PRIMARY KEY (release_id, currency, day));
CREATE TABLE folders (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id INTEGER NOT NULL, name TEXT NOT NULL,
  count INTEGER NOT NULL, PRIMARY KEY (user_id, id));
CREATE TABLE collection_items (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, instance_id INTEGER NOT NULL,
  release_id INTEGER NOT NULL, folder_id INTEGER NOT NULL, date_added TEXT NOT NULL, PRIMARY KEY (user_id, instance_id));
CREATE TABLE wants (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, release_id INTEGER NOT NULL,
  date_added TEXT NOT NULL, PRIMARY KEY (user_id, release_id));
CREATE TABLE collection_value (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, minimum TEXT NOT NULL,
  median TEXT NOT NULL, maximum TEXT NOT NULL, fetched_at TEXT NOT NULL);
CREATE TABLE sync_state (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, phase TEXT NOT NULL,
  page INTEGER NOT NULL, pages INTEGER, error TEXT, updated_at TEXT NOT NULL);

CREATE INDEX idx_collection_items_release ON collection_items(release_id);
CREATE INDEX idx_wants_release ON wants(release_id);
CREATE INDEX idx_releases_enriched_at ON releases(enriched_at);
CREATE INDEX idx_releases_master_id ON releases(master_id);
