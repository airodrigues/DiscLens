-- restarts: how many times the current sync started over because a later page of a list no longer existed.
ALTER TABLE sync_state ADD COLUMN restarts INTEGER NOT NULL DEFAULT 0;
