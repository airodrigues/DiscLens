-- reconnect_needed_at: set when the browser reports that Discogs refused the account's token. The session stays alive (a
-- fresh login from it swaps the token into this same account) and the flag is cleared by that login.
ALTER TABLE users ADD COLUMN reconnect_needed_at TEXT;
-- seen_ids: the ids (instance ids for the collection phase, release ids for the wantlist phase) confirmed so far by the
-- running sync, comma separated. The end-of-phase sweep deletes rows not in this list, so no row has to be rewritten to be marked.
ALTER TABLE sync_state ADD COLUMN seen_ids TEXT NOT NULL DEFAULT '';
-- work_scan_after: the browser worker's whole-collection scans (never priced, stale price) found nothing and do not run
-- again before this instant; a finished sync or a currency change clears it.
ALTER TABLE users ADD COLUMN work_scan_after TEXT;
