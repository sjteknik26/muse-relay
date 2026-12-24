-- Upgrade the initial schema. Preserve existing IDs, replies and leases.
CREATE TABLE channels (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL,
  token_box TEXT,
  connected INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE muses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  bot_id INTEGER NOT NULL REFERENCES channels(id),
  key_hash TEXT UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 1,
  dm TEXT NOT NULL,
  groups_mode TEXT NOT NULL,
  users TEXT NOT NULL,
  groups TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 50,
  prompt TEXT NOT NULL DEFAULT '',
  last_poll INTEGER,
  created INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO channels(id,username,connected) SELECT id,username,1 FROM bot;
INSERT INTO muses(id,name,bot_id,dm,groups_mode,users,groups)
  SELECT 'main','私人助手',id,
    CASE WHEN json_array_length(users)>0 THEN 'list' ELSE 'off' END,
    CASE WHEN json_array_length(users)>0 THEN 'list' ELSE 'public' END,
    users,'[]' FROM bot;

ALTER TABLE jobs ADD COLUMN muse_id TEXT NOT NULL DEFAULT 'main';
ALTER TABLE jobs ADD COLUMN source_bot INTEGER;
ALTER TABLE jobs ADD COLUMN update_id INTEGER;
UPDATE jobs SET source_bot=(SELECT id FROM bot), update_id=id;
CREATE UNIQUE INDEX telegram_update ON jobs(source_bot,update_id);
CREATE INDEX muse_pending ON jobs(muse_id,until_ts,id) WHERE done IS NULL;
CREATE INDEX muse_chat ON jobs(muse_id,chat_id,id) WHERE done IS NULL;
CREATE TABLE login_limits (ip_hash TEXT PRIMARY KEY, fails INTEGER NOT NULL, expires INTEGER NOT NULL);
