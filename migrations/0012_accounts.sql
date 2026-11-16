-- Accounts are identified by the hash of the access token pair (token_hash). Seed users have no token, so it is nullable.
-- SQLite cannot add a UNIQUE column, so the uniqueness comes from a unique index (NULLs do not collide).
ALTER TABLE users ADD COLUMN token_hash TEXT;
ALTER TABLE users ADD COLUMN discogs_id INTEGER;
CREATE UNIQUE INDEX idx_users_token_hash ON users(token_hash);

-- Device codes: 6 digits shown once, stored as SHA-256 only, valid 10 minutes, single use.
CREATE TABLE device_codes (code_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
CREATE INDEX idx_device_codes_user ON device_codes(user_id);

-- Failed redemptions per 10-minute window (global): after 30 the window answers rate_limited.
CREATE TABLE device_code_failures (window TEXT PRIMARY KEY, count INTEGER NOT NULL);
