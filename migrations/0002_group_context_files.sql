-- Apply once after 0001. Existing routes keep their text-only behavior.
ALTER TABLE muses ADD COLUMN shared_groups TEXT NOT NULL DEFAULT '[]';
ALTER TABLE muses ADD COLUMN attachments INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN shared_reply TEXT;
ALTER TABLE jobs ADD COLUMN file_message_id INTEGER;
CREATE INDEX shared_topic ON jobs(chat_id,thread_id,done DESC,id DESC)
  WHERE shared_reply IS NOT NULL;
