ALTER TABLE releases ADD COLUMN tracks_text TEXT;
ALTER TABLE releases ADD COLUMN tracks_at TEXT;
CREATE INDEX idx_releases_tracks_todo ON releases(user_id) WHERE tracks_at IS NULL AND enriched_at IS NOT NULL;
