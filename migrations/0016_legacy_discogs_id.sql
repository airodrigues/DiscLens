-- Before the browser-calls redesign, users.id was the Discogs user id and signed-in accounts had no discogs_id.
-- Label them, so "Reconectar" (a login with an active session and the same Discogs id) swaps the token onto the same
-- account instead of opening a new one. Seed users (no token) stay unlabeled.
UPDATE users SET discogs_id = id WHERE discogs_id IS NULL AND token_hash IS NULL AND token_enc IS NOT NULL;
