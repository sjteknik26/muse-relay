ALTER TABLE chat_groups ADD COLUMN chat_type TEXT;
ALTER TABLE chat_groups ADD COLUMN prompt TEXT NOT NULL DEFAULT '';
ALTER TABLE chat_groups ADD COLUMN rules TEXT NOT NULL DEFAULT '';
ALTER TABLE chat_groups ADD COLUMN moderator_id TEXT REFERENCES muses(id) ON DELETE SET NULL;
ALTER TABLE chat_groups ADD COLUMN actions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE group_bots ADD COLUMN can_delete INTEGER;
ALTER TABLE group_bots ADD COLUMN can_restrict INTEGER;

CREATE TABLE moderation_log (
  chat_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  muse_name TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'unknown',
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY(chat_id,message_id)
);
CREATE INDEX moderation_history ON moderation_log(chat_id,created DESC);
