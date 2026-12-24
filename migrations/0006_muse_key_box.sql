-- Keep key_hash for authentication. Older hashes remain valid until the next use.
ALTER TABLE muses ADD COLUMN key_box TEXT;
