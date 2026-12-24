ALTER TABLE jobs ADD COLUMN private_session TEXT;
ALTER TABLE jobs ADD COLUMN private_box TEXT;
CREATE INDEX private_history ON jobs(private_session,id DESC) WHERE private_box IS NOT NULL;
CREATE INDEX private_expiry ON jobs(done) WHERE private_box IS NOT NULL;
