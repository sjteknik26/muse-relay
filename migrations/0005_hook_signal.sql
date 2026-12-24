-- Opt in per Muse. A public signal ID never grants access to jobs.
ALTER TABLE muses ADD COLUMN signal_id TEXT;
CREATE UNIQUE INDEX muse_signal ON muses(signal_id) WHERE signal_id IS NOT NULL;
