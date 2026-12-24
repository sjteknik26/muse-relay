CREATE TABLE bridge_settings (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  owner_id INTEGER CHECK(owner_id>0),
  revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO bridge_settings(singleton) VALUES(1);

ALTER TABLE moderation_log ADD COLUMN actor_id INTEGER;
ALTER TABLE moderation_log ADD COLUMN target_message_id INTEGER;
