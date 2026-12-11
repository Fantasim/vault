-- Vault schema v1 (docs/PROTOCOL.md). Never edit once released: add 0002_*.sql instead.
-- Times are Unix milliseconds. Sizes are bytes.

CREATE TABLE users (
  id          INTEGER PRIMARY KEY,
  username    TEXT    NOT NULL UNIQUE,
  kdf_salt    TEXT    NOT NULL,                  -- b64u, 16 bytes
  kdf_iter    INTEGER NOT NULL,
  auth_salt   BLOB    NOT NULL,                  -- the server's own salt for the proof hash
  auth_hash   BLOB    NOT NULL,                  -- SHA-256(auth_salt || auth)
  wrap_master TEXT    NOT NULL,                  -- b64u, the master key wrapped by the password
  admin       INTEGER NOT NULL DEFAULT 0,
  quota       INTEGER,                           -- bytes of stored (ciphertext) data; NULL = no limit (admin)
  disabled_at INTEGER,                           -- paused account: can read, cannot add
  invited_by  INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL DEFAULT 0,
  rev         INTEGER NOT NULL DEFAULT 0         -- per-member change counter (index sync)
);

CREATE TABLE sessions (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash BLOB    NOT NULL UNIQUE,            -- SHA-256 of the cookie token
  label      TEXT    NOT NULL DEFAULT '',        -- "Chrome on Windows"
  ip         TEXT    NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  expires_at INTEGER NOT NULL                    -- slides forward while the session is used
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expires ON sessions(expires_at);

CREATE TABLE invites (
  code       TEXT    PRIMARY KEY,
  quota      INTEGER,                            -- NULL = first account (admin, no limit)
  note       TEXT    NOT NULL DEFAULT '',        -- "For Hugo" (only the admin sees it)
  created_by INTEGER REFERENCES users(id),       -- NULL = the operator (`vault invite`)
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_by    INTEGER REFERENCES users(id),
  used_at    INTEGER
);
CREATE INDEX invites_expires ON invites(expires_at);

CREATE TABLE auth_failures (
  key          TEXT    PRIMARY KEY,              -- "ip:1.2.3.4" or "user:alice"
  fails        INTEGER NOT NULL,
  last_at      INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE folders (
  id         TEXT    PRIMARY KEY,                -- b64u, 22 chars, made by the browser
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent     TEXT    NOT NULL DEFAULT '',        -- '' = top level
  name       TEXT    NOT NULL,                   -- b64u ciphertext
  created_at INTEGER NOT NULL,
  rev        INTEGER NOT NULL,
  deleted_at INTEGER,                            -- in the bin since
  trash_root TEXT                                -- id of the item whose trashing took this one along
);
CREATE INDEX folders_user_rev ON folders(user_id, rev);
CREATE INDEX folders_parent ON folders(user_id, parent);
CREATE INDEX folders_deleted ON folders(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE files (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder     TEXT    NOT NULL DEFAULT '',
  size_plain INTEGER NOT NULL,                   -- plain bytes (as sent by the browser; needed to check chunk sizes)
  size_ct    INTEGER NOT NULL,                   -- stored bytes = size_plain + 28 * chunks; what quotas count
  chunks     INTEGER NOT NULL,
  meta       TEXT    NOT NULL,                   -- b64u ciphertext (name, type, ...)
  key_wrap   TEXT    NOT NULL,
  ext        TEXT    NOT NULL DEFAULT '',
  kind       TEXT    NOT NULL DEFAULT 'other',
  fp         TEXT    NOT NULL,                   -- keyed fingerprint of the content
  src_fp     TEXT,                               -- fingerprint of the original when made smaller
  state      TEXT    NOT NULL DEFAULT 'uploading' CHECK (state IN ('uploading','ready')),
  thumb      INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,                   -- last chunk or change; unfinished uploads expire on it
  rev        INTEGER NOT NULL,
  deleted_at INTEGER,
  trash_root TEXT,
  UNIQUE (user_id, fp)
);
CREATE INDEX files_user_rev ON files(user_id, rev);
CREATE INDEX files_folder ON files(user_id, folder);
CREATE INDEX files_src_fp ON files(user_id, src_fp) WHERE src_fp IS NOT NULL;
CREATE INDEX files_state ON files(state, updated_at);
CREATE INDEX files_deleted ON files(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX files_stats ON files(user_id, kind, ext);

CREATE TABLE file_chunks (
  file_id TEXT    NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  idx     INTEGER NOT NULL,
  okey    TEXT    NOT NULL,                      -- object key in the storage backend
  size    INTEGER NOT NULL,                      -- stored (ciphertext) size
  PRIMARY KEY (file_id, idx)
);
CREATE INDEX file_chunks_okey ON file_chunks(okey);

-- Whenever a chunk row goes away (file purged, upload cancelled, chunk replaced by deleting first), its object is
-- queued for deletion in the backend. A job retries until it succeeds.
CREATE TABLE pending_deletes (
  okey       TEXT    PRIMARY KEY,
  tries      INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER file_chunks_gone AFTER DELETE ON file_chunks BEGIN
  INSERT OR IGNORE INTO pending_deletes (okey, created_at) VALUES (old.okey, CAST(strftime('%s','now') AS INTEGER) * 1000);
END;

CREATE TABLE tombstones (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    TEXT    NOT NULL CHECK (kind IN ('file','folder')),
  id      TEXT    NOT NULL,
  rev     INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, id)
);
CREATE INDEX tombstones_rev ON tombstones(user_id, rev);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Disk cache of locked chunks (internal/cache): one row per cached file.
CREATE TABLE cache_pieces (
  okey      TEXT    PRIMARY KEY,
  size      INTEGER NOT NULL,
  last_used INTEGER NOT NULL
);
CREATE INDEX cache_pieces_used ON cache_pieces(last_used);

-- Download history, the last 10 per file (PROTOCOL.md 6.4).
CREATE TABLE downloads (
  id         INTEGER PRIMARY KEY,
  file_id    TEXT    NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL,                   -- not a foreign key: the entry outlives the session
  at         INTEGER NOT NULL,                   -- started
  last_at    INTEGER NOT NULL,                   -- last chunk sent
  ip         TEXT    NOT NULL,
  device     TEXT    NOT NULL,
  how        TEXT    NOT NULL CHECK (how IN ('single','folder','page')),
  sent       INTEGER NOT NULL DEFAULT 0,
  size       INTEGER NOT NULL,
  complete   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX downloads_file ON downloads(file_id, at DESC, id DESC);
CREATE TRIGGER downloads_keep10 AFTER INSERT ON downloads BEGIN
  DELETE FROM downloads WHERE file_id = new.file_id AND id NOT IN
    (SELECT id FROM downloads WHERE file_id = new.file_id ORDER BY at DESC, id DESC LIMIT 10);
END;
