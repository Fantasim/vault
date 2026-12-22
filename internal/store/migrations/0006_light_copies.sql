-- Light copies of songs and videos (PROTOCOL.md 4.7, 6.8): a second, much smaller set of locked chunks of the same file,
-- made by the browser, played when the member wants to use less data. At most one per file; it never changes once
-- finished. It does not count in the member's space, only in what the service stores.

CREATE TABLE lights (
  file_id    TEXT    PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  id         TEXT    NOT NULL,                   -- b64u, 22 chars, made by the browser for each attempt
  size_plain INTEGER NOT NULL,
  size_ct    INTEGER NOT NULL,                   -- size_plain + 28 * chunks
  chunks     INTEGER NOT NULL,
  state      TEXT    NOT NULL DEFAULT 'uploading' CHECK (state IN ('uploading','ready')),
  updated_at INTEGER NOT NULL                    -- last chunk; unfinished ones expire on it
);
CREATE INDEX lights_state ON lights(state, updated_at);

CREATE TABLE light_chunks (
  file_id TEXT    NOT NULL REFERENCES lights(file_id) ON DELETE CASCADE,
  idx     INTEGER NOT NULL,
  okey    TEXT    NOT NULL,
  size    INTEGER NOT NULL,
  PRIMARY KEY (file_id, idx)
);
CREATE TRIGGER light_chunks_gone AFTER DELETE ON light_chunks BEGIN
  INSERT OR IGNORE INTO pending_deletes (okey, created_at) VALUES (old.okey, CAST(strftime('%s','now') AS INTEGER) * 1000);
END;

-- What the index tells the browser: set when a light copy is finished.
ALTER TABLE files ADD COLUMN light_id TEXT;
ALTER TABLE files ADD COLUMN light_size INTEGER;  -- plain bytes
