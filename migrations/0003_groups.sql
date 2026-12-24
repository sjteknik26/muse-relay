-- Existing shared_groups remain the source of membership. Zero turns means no automatic replies.
CREATE TABLE chat_groups (
  chat_id INTEGER PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  turns INTEGER NOT NULL DEFAULT 0,
  full_chat INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE group_bots (
  chat_id INTEGER NOT NULL REFERENCES chat_groups(chat_id),
  bot_id INTEGER NOT NULL REFERENCES channels(id),
  status TEXT NOT NULL DEFAULT 'unknown',
  can_send INTEGER, can_photo INTEGER, can_document INTEGER, read_all INTEGER,
  checked INTEGER,
  PRIMARY KEY(chat_id,bot_id)
);
INSERT OR IGNORE INTO chat_groups(chat_id)
  SELECT DISTINCT chat_id FROM jobs WHERE chat_id<0
  UNION SELECT CAST(g.value AS INTEGER) FROM muses m, json_each(m.groups) g
  UNION SELECT CAST(g.value AS INTEGER) FROM muses m, json_each(m.shared_groups) g;
ALTER TABLE jobs ADD COLUMN discussion_turn INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN discussion_rev INTEGER;
ALTER TABLE jobs ADD COLUMN discussion_until INTEGER;
CREATE UNIQUE INDEX one_discussion_turn ON jobs(chat_id,message_id,discussion_turn) WHERE discussion_turn>0;
ALTER TABLE jobs ADD COLUMN ambient INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX one_ambient_speaker ON jobs(chat_id,message_id) WHERE ambient=1;
CREATE TABLE group_messages (
  chat_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  thread_id INTEGER,
  from_id INTEGER NOT NULL,
  is_bot INTEGER NOT NULL,
  name TEXT NOT NULL,
  username TEXT,
  body TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY(chat_id,message_id)
);
CREATE INDEX group_timeline ON group_messages(chat_id,thread_id,created DESC,message_id DESC);
CREATE INDEX group_expiry ON group_messages(created);
