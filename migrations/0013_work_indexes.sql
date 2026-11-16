-- Background work (src/lib/server/work.ts) looks up the user's collection by release and prices by age.
CREATE INDEX IF NOT EXISTS idx_collection_items_user_release ON collection_items(user_id, release_id);
CREATE INDEX IF NOT EXISTS idx_release_prices_user_checked ON release_prices(user_id, checked_at);
