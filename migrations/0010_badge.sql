-- Collection genre badge: the dominant genre of the collection, computed in SQL at the end of every completed sync
-- (and once, lazily, for users who had no badge computed yet). badge_seen_genre is the last genre whose reveal
-- animation the user has seen (NULL = none, or cleared when the collection dropped below the minimum).
ALTER TABLE users ADD COLUMN badge_genre TEXT;
ALTER TABLE users ADD COLUMN badge_count INTEGER;
ALTER TABLE users ADD COLUMN badge_total INTEGER;
ALTER TABLE users ADD COLUMN badge_styles TEXT;
ALTER TABLE users ADD COLUMN badge_at TEXT;
ALTER TABLE users ADD COLUMN badge_seen_genre TEXT;
