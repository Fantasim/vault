-- Sharing a file or a folder by link (PROTOCOL.md 4.6, 6.6). The server keeps a salted hash of the proof, the sealed
-- title, the link's key sealed for the member (owner_wrap), and one row per shared file holding that file's key and
-- details sealed under the link's key. It never receives the link's secret, the password or a name.

CREATE TABLE shares (
  id          TEXT    PRIMARY KEY,                -- share_id: b64u of 16 bytes, made by the browser
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('file','folder')),
  root        TEXT    NOT NULL,                   -- id of the shared file or folder (no foreign key: a folder or a file)
  auth_salt   BLOB    NOT NULL,                   -- the server's own random salt
  auth_hash   BLOB    NOT NULL,                   -- SHA-256(auth_salt || s_auth)
  pw_salt     TEXT,                               -- salt_s (b64u) when the link has a password, else NULL
  title       TEXT    NOT NULL,                   -- title_s (b64u)
  owner_wrap  TEXT    NOT NULL,                   -- owner_wrap (b64u): only the member's metaKey opens it
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER,                            -- NULL = no end date
  stopped_at  INTEGER,                            -- stopped by the member, or its shared item was deleted for good
  ended_files INTEGER,                            -- how many rows it had when its rows were forgotten (stopped or run out)
  opens       INTEGER NOT NULL DEFAULT 0,
  sent        INTEGER NOT NULL DEFAULT 0          -- bytes served through it
);
CREATE INDEX shares_user ON shares(user_id, created_at DESC);
CREATE INDEX shares_root ON shares(user_id, root);
CREATE INDEX shares_stopped ON shares(stopped_at) WHERE stopped_at IS NOT NULL;
CREATE INDEX shares_expires ON shares(expires_at) WHERE expires_at IS NOT NULL;

-- One row per shared file. A file deleted for good takes its rows along.
CREATE TABLE share_items (
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  file_id  TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  key_wrap TEXT NOT NULL,                         -- key_wrap_s (b64u)
  meta     TEXT NOT NULL,                         -- meta_s (b64u)
  PRIMARY KEY (share_id, file_id)
);
CREATE INDEX share_items_file ON share_items(file_id);

-- The last 10 opens of each share, for the member.
CREATE TABLE share_opens (
  id       INTEGER PRIMARY KEY,
  share_id TEXT    NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  at       INTEGER NOT NULL,
  device   TEXT    NOT NULL,
  ip       TEXT    NOT NULL
);
CREATE INDEX share_opens_share ON share_opens(share_id, at DESC, id DESC);
CREATE TRIGGER share_opens_keep10 AFTER INSERT ON share_opens BEGIN
  DELETE FROM share_opens WHERE share_id = new.share_id AND id NOT IN
    (SELECT id FROM share_opens WHERE share_id = new.share_id ORDER BY at DESC, id DESC LIMIT 10);
END;

-- Reads through a link are written to the download history as how = 'link'. SQLite cannot change a CHECK, so the
-- table is made again with the same columns, rows, index and trigger. session_id is 0 for a link (no session).
CREATE TABLE downloads_new (
  id         INTEGER PRIMARY KEY,
  file_id    TEXT    NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL,
  at         INTEGER NOT NULL,
  last_at    INTEGER NOT NULL,
  ip         TEXT    NOT NULL,
  device     TEXT    NOT NULL,
  how        TEXT    NOT NULL CHECK (how IN ('single','folder','page','link')),
  sent       INTEGER NOT NULL DEFAULT 0,
  size       INTEGER NOT NULL,
  complete   INTEGER NOT NULL DEFAULT 0
);
INSERT INTO downloads_new (id, file_id, user_id, session_id, at, last_at, ip, device, how, sent, size, complete)
  SELECT id, file_id, user_id, session_id, at, last_at, ip, device, how, sent, size, complete FROM downloads;
DROP TABLE downloads;
ALTER TABLE downloads_new RENAME TO downloads;
CREATE INDEX downloads_file ON downloads(file_id, at DESC, id DESC);
CREATE TRIGGER downloads_keep10 AFTER INSERT ON downloads BEGIN
  DELETE FROM downloads WHERE file_id = new.file_id AND id NOT IN
    (SELECT id FROM downloads WHERE file_id = new.file_id ORDER BY at DESC, id DESC LIMIT 10);
END;
