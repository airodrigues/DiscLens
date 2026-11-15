-- retry_at: earliest retry_after of the (release, currency) pairs that failed with a backoff while serving the user;
-- the user is picked again when it is due. reset_at: when a finished sync last reset the user's flags; a tick that
-- started before it must not write "done" flags over that reset.
ALTER TABLE job_state ADD COLUMN retry_at TEXT;
ALTER TABLE job_state ADD COLUMN reset_at TEXT NOT NULL DEFAULT '';
