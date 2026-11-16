-- work_p2_after: no wanted release can be due before this instant (the worker's want query is skipped until then; a
-- finished sync or a currency change clears it). work_p3_after: release id up to which the never-priced scan already
-- handed out work (the scan resumes after it instead of re-reading the priced prefix; a sync or currency change clears it).
ALTER TABLE users ADD COLUMN work_p2_after TEXT;
ALTER TABLE users ADD COLUMN work_p3_after INTEGER NOT NULL DEFAULT 0;
