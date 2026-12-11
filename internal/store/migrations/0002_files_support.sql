-- Support for the file routes (BACKEND-2): retry schedule for object deletions, and indexes for bin restore/purge.

ALTER TABLE pending_deletes ADD COLUMN next_try INTEGER NOT NULL DEFAULT 0;   -- Unix ms; retried when now >= next_try
CREATE INDEX pending_deletes_next ON pending_deletes(next_try);

CREATE INDEX files_trash_root   ON files(user_id, trash_root)   WHERE trash_root IS NOT NULL;
CREATE INDEX folders_trash_root ON folders(user_id, trash_root) WHERE trash_root IS NOT NULL;
CREATE INDEX files_user_deleted ON files(user_id, deleted_at)   WHERE deleted_at IS NOT NULL;
