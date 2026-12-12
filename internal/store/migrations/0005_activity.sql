-- Activity and devices (PROTOCOL.md 6.7): a browser is a device (a random token in a cookie, only its hash here), every
-- session belongs to one, and the server keeps one line per thing done so a member can see what was not them.

CREATE TABLE devices (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash BLOB    NOT NULL,                   -- SHA-256 of the vault_dev cookie token
  label      TEXT    NOT NULL DEFAULT '',        -- "Chrome on Windows"
  ip         TEXT    NOT NULL DEFAULT '',        -- the address it was first seen from
  created_at INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  known_at   INTEGER,                            -- set = the member said "It was me" (or it made the account)
  UNIQUE (user_id, token_hash)
);

ALTER TABLE sessions ADD COLUMN device_id INTEGER NOT NULL DEFAULT 0;

-- Sessions that exist today become known devices (their browsers get the cookie at their next visit).
INSERT INTO devices (id, user_id, token_hash, label, ip, created_at, last_seen, known_at)
  SELECT id, user_id, randomblob(32), label, ip, created_at, last_seen, created_at FROM sessions;
UPDATE sessions SET device_id = id;
CREATE INDEX sessions_device ON sessions(device_id);

CREATE TABLE events (
  id        INTEGER PRIMARY KEY,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id INTEGER NOT NULL DEFAULT 0,          -- 0 = no session (a wrong password, a shared link's visitor)
  at        INTEGER NOT NULL,                    -- first
  last_at   INTEGER NOT NULL,                    -- last one folded into this line
  kind      TEXT    NOT NULL,
  n         INTEGER NOT NULL DEFAULT 1,
  files     TEXT    NOT NULL DEFAULT '',         -- up to 30 file ids, comma separated
  device    TEXT    NOT NULL DEFAULT '',         -- label at the time
  ip        TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX events_user ON events(user_id, id DESC);
CREATE INDEX events_user_at ON events(user_id, at);
CREATE INDEX events_last ON events(last_at);

-- Wrong passwords up to this moment were seen by the member ("It was me").
ALTER TABLE users ADD COLUMN activity_ack INTEGER NOT NULL DEFAULT 0;
