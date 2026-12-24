CREATE TABLE IF NOT EXISTS bot (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  id INTEGER NOT NULL,
  username TEXT NOT NULL,
  users TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  chat_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  thread_id INTEGER,
  payload TEXT,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  done INTEGER,
  lease TEXT,
  until_ts INTEGER NOT NULL DEFAULT 0,
  attempt INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL DEFAULT 0,
  busy_until INTEGER NOT NULL DEFAULT 0,
  reply_ids TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS pending ON jobs(until_ts, id) WHERE done IS NULL;
CREATE INDEX IF NOT EXISTS chat_order ON jobs(chat_id, id) WHERE done IS NULL;
CREATE INDEX IF NOT EXISTS completed ON jobs(done) WHERE done IS NOT NULL;
