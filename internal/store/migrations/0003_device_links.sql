-- Signing in on another device with a QR code (PROTOCOL.md 3.1). At most one link per account: making a new one
-- replaces the old one. A row stays after it was used or cancelled (so the signed-in device can tell which) and is
-- purged once it has expired. The server cannot open `wrap`: its key only travels inside the QR code.

CREATE TABLE device_links (
  id           TEXT    PRIMARY KEY,                -- dl_id: b64u of 16 bytes, derived by the browser from the QR code
  user_id      INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  auth_salt    BLOB    NOT NULL,                   -- the server's own random salt
  auth_hash    BLOB    NOT NULL,                   -- SHA-256(auth_salt || dl_auth)
  wrap         TEXT    NOT NULL,                   -- wrap_dl (b64u); emptied as soon as the link is used or cancelled
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,                   -- created_at + 10 minutes
  used_at      INTEGER,
  cancelled_at INTEGER                             -- cancelled by the member, or ended by a password change
);
CREATE INDEX device_links_expires ON device_links(expires_at);
