-- Unlocked folders (PROTOCOL.md 4.8). A folder with open = 1, and everything below it, is unlocked: the server holds the
-- key of every ready file in it (files.open_key, 32 bytes), and of no other file.
ALTER TABLE folders ADD COLUMN open INTEGER NOT NULL DEFAULT 0;
ALTER TABLE files ADD COLUMN open_key BLOB;
CREATE INDEX folders_open ON folders(user_id) WHERE open = 1;
CREATE INDEX files_open ON files(user_id) WHERE open_key IS NOT NULL;
