-- seen: 1 = confirmed by the current sync, 0 = marked at the start of a phase and removed when it completes.
ALTER TABLE collection_items ADD COLUMN seen INTEGER NOT NULL DEFAULT 1;
ALTER TABLE wants ADD COLUMN seen INTEGER NOT NULL DEFAULT 1;
-- locked_at: set while a sync step runs, so two concurrent callers cannot work the same page.
ALTER TABLE sync_state ADD COLUMN locked_at TEXT;
