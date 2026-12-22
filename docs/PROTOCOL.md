# Vault protocol (v1)

Single source of truth shared by the Go server (`internal/server`) and the browser client (`web/`).
If the two disagree, this file wins; change it first. Product decisions: `docs/PLAN.md`. Screens: `docs/mockup/`.

**Sizes that people see are decimal** (1 KB = 1000 bytes, 1 GB = 10^9, like Hetzner, iPhone and disk labels): space limits, the 100 MB minimum, `VAULT_*_GB` settings, cache sizes and every size shown in the app. Chunks stay 4 MiB (binary) and the per-file limit stays 20 GiB, worded "20 GB" in the UI.

All binary values travel as **base64url without padding** ("b64u"). Bodies are JSON (UTF-8) except encrypted file
data, which is raw `application/octet-stream`. Times are Unix milliseconds. Sizes are bytes.

## 1. Trust model in one paragraph

Files are encrypted in the browser before they leave it, with keys that only the member's password can unlock
(WebCrypto only, no third-party crypto code). The server and the storage box hold **ciphertext only**. The server
knows: usernames, how many files and folders each member has, their encrypted sizes, dates, how folders nest (not
their names), each file's **extension** and **kind** (sent in clear on purpose, for the admin's usage view, 4.5), and
when and from where files are read and what each device did (6.7). It never receives a password, a key, a file name or
file content, with one exception the member chooses: the key of a file in a folder they **unlocked** (4.8).

A member can **share a file or a folder with a link** (4.6). The link carries its own key after the `#`, which never
reaches the server, so the server still cannot read anything; but whoever holds the link can read what it shares,
without an account, until the member stops it or it runs out. Sharing is the only way anyone but the member reads a
file, and the only part of the server that answers people who are not signed in with file data.

Accounts are a name and a password. There is **no recovery**: a forgotten password cannot be reset by anyone, and the
files of that account stay locked for good.

What the server's own cryptography does **not** protect: the folder tree (which folder holds which), each file's `ext`
and `kind`, `rev` counters and sizes are plain data the server could change. A malicious or hacked server could
rearrange folders, roll back a rename or the locking of a folder (an older sealed name is still valid) or choose which viewer opens a file; it
still cannot read names or contents, nor forge a name or a chunk (every sealed piece is bound to its id by its AAD).
Backups of the database go to the same Storage Box and use the same SFTP credentials as the files, so a hacked server
could delete both: the independent safety net is the Storage Box's own snapshots, which Vault cannot touch.

## 2. Primitives (WebCrypto names)

| Use | Algorithm |
|---|---|
| Password stretching | PBKDF2-HMAC-SHA-256, 600 000 iterations, 16-byte random salt |
| Key separation | HKDF-SHA-512 (empty salt unless stated), 256-bit output |
| Encryption | AES-256-GCM, 12-byte random IV, 128-bit tag |
| Fingerprint | HMAC-SHA-512 |
| Hashes | SHA-256 (chunk hashes), SHA-256 (server-side auth proof storage) |

Passwords are normalised with `normalize("NFKC")`, then UTF-8 encoded. The browser enforces: at least 16 characters
**and** zxcvbn-ts score 4 with at least 10^20 estimated guesses ("Very strong"). The server cannot know the password
and does not check it.

## 3. Account keys

```
base        = PBKDF2(password, salt, iter, 256 bit)
kek         = HKDF(base, info="vault/v1/kek")    -> AES-GCM key (encrypt/decrypt), never leaves the browser
auth        = HKDF(base, info="vault/v1/auth")   -> 32 bytes, sent to the server as the sign-in proof
master      = 32 random bytes, made in the browser at sign-up, constant for the life of the account
wrap_master = iv(12) || AES-GCM(kek, iv, master, aad = "vault/v1/master|" + username)
metaKey     = HKDF(master, info="vault/v1/meta") -> AES-GCM key (names, file keys)
fpKey       = HKDF(master, info="vault/v1/fp")   -> HMAC-SHA-512 key (duplicate detection)
```

The server stores `kdf{salt,iter}`, `SHA-256(auth_salt || auth)` with its own random `auth_salt`, and `wrap_master`.
After sign-in the browser keeps `metaKey` and `fpKey` as **non-extractable** `CryptoKey`s in IndexedDB, so a reload or a
new tab does not ask for the password again. "Sign out of this device" deletes them (and the local index cache).

Changing the password re-wraps `master` under the new `kek`; no file is re-encrypted. **`master` itself does not change**:
whoever holds the old password together with an old copy of `wrap_master` (an old database backup, a Storage Box
snapshot, a server log) can still unlock the files. Changing the password protects new sign-ins, not the past. If a
password leaked together with a copy of the data, the files have to be moved to a new account (the Settings screen says
so). Rotating `master` would mean re-sealing every `key_wrap`, meta and folder name (the chunks need no change) and is
not implemented.

Usernames: `^[a-z0-9_-]{3,24}$`, case-folded by the browser (the case-folded name is what goes into every AAD).
The browser refuses a server-sent KDF with fewer than 600 000 iterations or an unusable salt.

### 3.1 Signing in on another device with a QR code

A signed-in device can hand the account to another device (a phone) without the password being typed there. The
signed-in device no longer holds `master` (only the non-extractable `metaKey` and `fpKey`), so the member types the
password once on it: the browser fetches `wrap_master` and `kdf` (`GET /api/me`), derives `kek` and unwraps `master`
for a moment, which also proves the password. Then:

```
ls      = 32 random bytes, made on the signed-in device; it only ever travels inside the QR code
dl_id   = b64u(HKDF(ls, info="vault/v1/dl-id", 128 bit))
dl_auth = HKDF(ls, info="vault/v1/dl-auth")                -> 32 bytes
dl_kek  = HKDF(ls, info="vault/v1/dl-kek")                 -> AES-GCM key
wrap_dl = iv(12) || AES-GCM(dl_kek, iv, master, aad = "vault/v1/device|" + username)
QR      = https://<host>/#device=<b64u(ls)>
```

The signed-in device sends `{id: dl_id, auth: dl_auth, wrap: wrap_dl}` and forgets `master` and `ls` when the dialog
closes. The server keeps `SHA-256(auth_salt || dl_auth)` and `wrap_dl` for **10 minutes**, **single use**, **one open
link per account** (a new one replaces the old one), and empties `wrap_dl` as soon as the link is used or cancelled (a
wrong `auth` does not use it up). The new device reads the fragment (which never reaches the server) and at once
removes it from the address bar and the history entry (also when only the fragment changed in a tab where Vault was
already open), derives the same three values, claims the link with `{id, auth}`, receives `wrap_dl`, the username and a
session, unwraps `master`, derives `metaKey` and `fpKey` as non-extractable keys, and stores them as after a normal
sign-in. Before storing them or showing anything of the account, it names the account and asks ("Signed in as marie":
Continue, or "This is not me", which signs out and keeps nothing), because whoever sends a link could otherwise slip
someone into their own account unnoticed and receive whatever that person then adds.

The server only ever sees `dl_id`, `dl_auth` and ciphertext, so it cannot unwrap `wrap_dl`. **The QR code is a full key
to the account for those 10 minutes** (whoever photographs the screen can sign in): the UI says so, only shows it
after the password was typed, counts the time down, lets the member cancel it, and tells the signed-in device when the
link was used. A paused account can still be linked (it can still read). Changing the password ends every open link.

## 4. Files

### 4.1 Ids

Folder and file ids are 16 random bytes as b64u (22 characters), **made by the browser**, so they can be bound into the
encryption (AAD) before the server is asked. The server refuses an id that exists (`409 exists`).

### 4.2 Encryption

```
fileKey  = 32 random bytes, one per file
key_wrap = b64u(iv || AES-GCM(metaKey, iv, fileKey, aad = "vault/v1/fkey|" + fileId))
meta     = b64u(iv || AES-GCM(metaKey, iv, pad64(JSON), aad = "vault/v1/meta|" + fileId))
           JSON = {name, type (MIME), size (plain bytes), mtime?, taken? (date taken, ms), w?, h?, dur?, smaller? (true when made smaller),
                   title?, artist?, album? (music: what the song's own tags say; title "" = read, it has none)}
name     = b64u(iv || AES-GCM(metaKey, iv, pad64(utf8(folderName)), aad = "vault/v1/folder|" + folderId))

CS       = 4 MiB (4 194 304 bytes) of plaintext per chunk
n        = max(1, ceil(size / CS))               (an empty file is one empty chunk)
chunk_i  = iv || AES-GCM(fileKey, iv, plain[i*CS .. min((i+1)*CS, size)), aad = "vault/v1/chunk|" + fileId + "|" + i + "|" + n)
thumb    = iv || AES-GCM(fileKey, iv, webp-or-jpeg, aad = "vault/v1/thumb|" + fileId)   (long side at most 320 px, at most 64 KiB)
```

`pad64` appends spaces so the length is a multiple of 64 (hides the exact name length); readers `JSON.parse` as is (for
folder names, trim). Each chunk carries its index and the chunk count in its AAD, so chunks cannot be reordered, dropped
at the end, or swapped between files without the browser noticing. A chunk is `CS + 28` bytes, except the last
(`28 .. CS + 28`). The file's stored size is `size_ct = size + 28 * n`; quotas count `size_ct`.

Names the member types (rename, new folder) may not contain `/`, `\\` or control characters, and may not be `.` or `..`; names that
come from the device (picked files, dropped folders) have those characters replaced by `_` and lone surrogates repaired before
they are sealed.

There are **no large previews**: the viewers open the real file. Thumbnails are made by the browser at upload (pictures,
and one frame of a video) and kept on the server's disk; they do not count against the quota. A file without a
thumbnail (older file, new kind of viewer) gets one made and `PUT` the first time it is opened.

### 4.3 Duplicates

A member cannot store the same content twice (same bytes = same file, whatever the name):

```
h_i = SHA-256(plain chunk i)
fp  = b64u(HMAC(fpKey, "vault/v1/fp|" || uint64be(size) || h_0 || h_1 || ... || h_{n-1}))
```

`fp` is unique per member across uploads, ready files and files in the bin. When the browser **made a photo or video
smaller**, it uploads the smaller bytes (`fp` of those) and also sends `src_fp`, the fingerprint of the original. A new
upload is a duplicate when its `fp` or its `src_fp` equals the `fp` or `src_fp` of any existing file of that member, so
adding the original again later is refused too. Because `fpKey` is the member's own, the server cannot tell what a file
is, nor whether two members hold the same file.

### 4.4 Making smaller (browser only)

Optional, per batch, before locking. The server only sees the result (a normal file, `meta.smaller = true`, plus
`src_fp`). Originals never leave the device.

### 4.5 Extension and kind

The browser sends `ext` (the lower-case extension of the name, `^[a-z0-9]{1,10}$` or `""`) and `kind` (one of
`photo video music pdf text data code archive other`) in clear, so the admin page can show what kinds of files use the
space. This is the only thing about a file's content the server learns.

### 4.6 Sharing by link

The member's browser makes, per share:

```
share_id = 16 random bytes as b64u (22 characters), made by the browser (like every id)
sk       = 32 random bytes: the share secret. It only ever travels inside the link, after the #
link     = https://<host>/s/<share_id>#<b64u(sk)>
pw       = "" , or PBKDF2-HMAC-SHA-256(NFKC(password), salt_s, 600 000 iterations, 256 bit) when the member asks for a password
           (salt_s = 16 random bytes, stored by the server and given to whoever asks for the share)
ikm      = sk || pw
shareKey = HKDF(ikm, info="vault/v1/share")       -> AES-GCM key: wraps what the receiver needs
s_auth   = HKDF(ikm, info="vault/v1/share-auth")  -> 32 bytes: proves to the server that the visitor has the link (and the password)
```

and, for the shared file, or for **every file under the shared folder** (at any depth, not in the bin):

```
key_wrap_s = b64u(iv || AES-GCM(shareKey, iv, fileKey, aad = "vault/v1/share-fkey|" + share_id + "|" + fileId))
meta_s     = b64u(iv || AES-GCM(shareKey, iv, pad64(JSON), aad = "vault/v1/share-meta|" + share_id + "|" + fileId))
             JSON = the file's meta (4.2) plus, in a shared folder, path: [names of the folders between the shared folder and the file]
title_s    = b64u(iv || AES-GCM(shareKey, iv, pad64(utf8(name of the shared file or folder)), aad = "vault/v1/share-title|" + share_id))
owner_wrap = b64u(iv || AES-GCM(metaKey, iv, ikm, aad = "vault/v1/share-owner|" + share_id))
```

Nothing is re-encrypted: chunks and thumbnails stay sealed under `fileKey` with their own AAD (4.2), and the receiver
unwraps `fileKey` with `shareKey`. `owner_wrap` lets any of the member's devices show the link again (its first 32
bytes are `sk`) and wrap files added later; the password itself is stored nowhere, so the member has to pass it on
personally and cannot be shown it again.

**What the server keeps:** `share_id`, the member, `kind` (`file` or `folder`), the id of the shared file or folder,
`SHA-256(auth_salt || s_auth)` with its own random salt (as for the sign-in proof), `salt_s` when there is a password,
`title_s`, `owner_wrap`, `expires_at` or none, when it was made and stopped, and one row per shared file
(`key_wrap_s`, `meta_s`). It never receives `sk`, `pw`, `shareKey` or a name. It learns which files are shared, and
when and from where a link is opened.

**What the server enforces on every read through a share**, whatever rows exist: the share is not stopped and not
expired; the file has a row in the share; the file is not in the bin and not purged; and for a folder share the file
still lies under the shared folder (the server knows how folders nest), with no folder in between in the bin. So
moving a file out of a shared folder, or deleting it, ends its sharing at once, even before the member's browser has
tidied the rows. Trashing or purging the shared file or folder itself ends the share (restoring from the bin brings it back
while the share still stands; purging it stops the share for good).

**Keeping a folder share up to date:** only the member's browser can wrap a `fileKey`. Whenever it is open and its
index changes, it compares each of its folder shares with what is under the folder and sends the missing rows (new
files, renamed files and files moved in get a fresh `key_wrap_s` / `meta_s`) and removes the rows that no longer belong.
A file added from another device appears in the share the next time one of the member's browsers runs. Renaming the
shared file or folder itself refreshes `title_s` the same way.

**The visitor:** opens the link; the page reads `sk` from the fragment (and keeps the fragment: the link is meant to
be kept and passed on), asks the server about the share (`kind`, `has_password`, `salt_s`), asks for the password when
there is one, derives `shareKey` and `s_auth`, and opens the share with `s_auth`. The server answers with a **grant**
(below) and the rows; the page unwraps them and shows the file, or the folder's files by `path`, with the same
viewers and the same service-worker reader as a member (section 7), read-only: open and save, nothing else. A wrong
password or a damaged link fails the proof at the server and would fail the unwrap locally.

**Limits a member should know (the UI says so):** the link is the key: anyone who gets it (and the password, when
there is one) can read what it shares, and can pass it on. Stopping a share stops every later read at once, but cannot
take back what was already saved. A share with no end date lasts until it is stopped. Reads through a share use the
server's bandwidth and are counted in the file's download history (6.4, `how = "link"`).

### 4.7 Light copies

A piece opens only as a whole (4 MiB), and a song or a video weighs what it weighs, so playing on a phone's data costs the
whole file. A **light copy** is a second, much smaller version of a song or a video, made by one of the member's own
browsers (the server cannot: it cannot open the file; in an unlocked folder it can and does, 4.8) and locked like the original. The player uses it when "Use less data"
is on; everything else (saving, sharing, zips) always uses the original.

- Music: MP4 with AAC at about 96 kbit/s, with the song's title, artist, album and a small cover. Video: MP4 with H.264 at
  most 480 lines, about 0.9 Mbit/s with its sound.
- It belongs to its file: same `fileKey`, its own random `light_id` (22 characters, like any id, new for every attempt)
  and its own AAD, so a piece of it cannot pass for a piece of the original or of another attempt:
  `light_i = iv || AES-GCM(fileKey, iv, chunk_i, aad = "vault/v1/light|" + fileId + "|" + light_id + "|" + i + "|" + n)`,
  chunks of 4 MiB as in 4.2.
- A file has at most one, it is never changed once finished, and it goes when the file goes. Its size must be at most three
  quarters of the original (a file that is already small gets none).
- It does **not** count in the member's space. It counts in what the service stores (the service cap, the admin's figures).
- What the server learns: that a file has a light copy, its size, and that it was played. The name, the type and the length
  stay locked (the type follows from the file's `kind`: `audio/mp4` or `video/mp4`).
- A visitor of a shared link (4.6) gets the original only.

### 4.8 Unlocked folders

A member can **unlock** a folder: from then on the server can open the files in it. That is the one exception to "the server
never receives a key", it is chosen folder by folder, and folders are locked unless chosen otherwise. In return the
server sends its songs and videos ready to play (6.9), and a player then takes only the bytes it plays.

- A folder marked `open`, **and everything below it at any depth**, is unlocked. The server holds the `fileKey` of a finished
  file (Recently deleted included) **if and only if** the file is in an unlocked folder. It makes this true again in the
  same transaction as every change (unlock, lock, move, restore, delete for good, finished upload).
- The server gets file keys only: never a name, a `meta`, the password, `metaKey` or the key of any other file. What is
  stored stays encrypted as in 4.2, and unlocking or locking sends no file again. The one thing that is ever unlocked on the
  server's disk is a light copy while it is being made (next point).
- **The server makes the light copies** (4.7) of songs and videos in unlocked folders, one at a time, when it has `ffmpeg`
  (`me.makes_light`; browsers then leave those files to it). The result is locked with the file's own `fileKey` and stored
  exactly like one from a browser, so it stays when the folder is locked again. `ffmpeg` reads files that come from
  anywhere, so it is boxed in: started with an empty environment, and held by the kernel (Landlock, Linux 6.7 or later; without
  it nothing is converted) to reading the system's programs, writing in one empty folder of its own, and opening TCP connections to one
  port of the machine itself, where the file is served to it at a random address. The copy lies unlocked in that folder
  (`convert/` in the data folder) until it is stored; the folder is emptied at once, and again at start-up. Locking the
  folder or deleting the file stops the work within seconds.
- **Unlocking asks for the password**: the browser opens `wrap_master` with it (a wrong password is never sent) and sends
  `auth`, which the server checks with the same slowing down as a sign-in, so a stolen session alone cannot unlock anything.
  The same goes for moving locked files into an unlocked folder. A new, empty folder can be made unlocked without it, and
  files added to an unlocked folder give their key when they are finished.
- **Locking again is instant**: the server erases the keys (`secure_delete`). Backups of the database made meanwhile still
  hold them until they are replaced, and a browser may keep a song it played for up to 7 days (signing out clears it).
- **The server cannot unlock a folder by itself.** The name of an unlocked folder is sealed with
  `aad = "vault/v1/folder-open|" + folderId` instead of `"vault/v1/folder|"`, which only the member's devices can do. The
  browser takes a folder for unlocked only when the server says `open` **and** its name opens that way; it hands over keys
  for no other folder, whatever the server answers. (As in section 1, a hacked server could still move a folder below an
  unlocked one, or claim that a folder that was unlocked once still is.)
- Whoever controls the server, or steals its database together with the files, can read what is in unlocked folders.

## 5. Storage, cache, backups (server side)

**Storage** is one interface, `Backend { Put(key, reader, size), Get(key, offset, length), Delete(key), Stat(key),
Free() }`, with two implementations: `sftp` (the Hetzner Storage Box, over SSH key, `pkg/sftp`) and `dir` (a local
folder, for development and tests). Chosen with `VAULT_STORAGE=dir:/path` or `VAULT_STORAGE=sftp://user@host:port/base`
plus `VAULT_SFTP_KEY` (path to the private key) and `VAULT_SFTP_KNOWN_HOSTS`. Object keys are random
(`v1/ab/cd/<32 hex>`); a provider cannot tell which objects belong to the same file. A chunk is one object.

**Disk cache** (`internal/cache`): a directory on the VPS holding locked chunks already fetched from the backend, LRU
by last use, size set by the admin (setting `cache_bytes`, default 100 GB, min 1 GB, max 80 % of the free disk),
index in SQLite (`cache_pieces`). A chunk is added only when it is read **to open** something (no download intent),
and only when the file's `size_ct` is at most `cache_max_file` (setting, default 1 GB). Downloads read from the cache
when the chunk is there, but never add it and never refresh its last-use time. Deleting a file for good purges its
chunks from the cache. The cache is never backed up. Counters (hits, misses, evictions) feed the admin card.

**Thumbnails**: files under `data/thumbs/`, never evicted, removed with the file.

**Database backup**: every night (03:00 server time) `VACUUM INTO` a temp file, encrypted and written to the backend under
`backups/<date>.db.enc`, the 14 newest kept. Format `VAULTBK2`: a 16-byte random salt, a per-backup key
`HKDF-SHA-256(VAULT_BACKUP_KEY, salt, "vault/v1/backup")`, then 1 MiB AES-256-GCM segments with counter nonces, a last-segment
flag and the segment number in the AAD (truncation, reordering and edits are detected). The first draft of the format
(`VAULTBK1`, random nonce prefix under the long-lived key) was never released and is refused. The Storage
Box's own daily snapshots (set up in Hetzner's console) are a separate safety net and are not managed by Vault. When
the box is set up as in `deploy/SETUP.md` step 9 (automatic snapshots, daily, keep 7), it keeps 7 daily snapshots, so a
file deleted for good can still be found on the box for up to 7 days; the "How it works" page says so. They sit on the
same box, so they are not a second copy.

## 6. HTTP API

Mutating requests (POST/PUT/PATCH/DELETE) must send the header `X-Vault: 1` (and `Content-Type: application/json` when
the body is JSON). Cookie `__Host-vault_session` (`vault_session` in plain-http development): `HttpOnly; Secure; SameSite=Strict; Path=/`,
no Domain, 30 days sliding (renewed on use). The `__Host-` prefix makes browsers refuse a cookie planted by a sibling
subdomain. HSTS is sent with `includeSubDomains` outside development.
Errors: `{"error":"code","message":"..."}` with an HTTP status; codes are stable strings the UI maps to plain words.

### 6.1 Door and session

The invitation link is `https://<host>/#join=<CODE>`; the fragment never reaches the server. Only the admin makes
invites (6.5). The **first account ever** is made with a code from `vault invite` (run on the server, the only way to
get one when there are no users) and is the admin; it has no quota.

| Call | Body | Result |
|---|---|---|
| `GET /api/state` | | `{user:null\|{id,username,admin}, version, first:bool}` (`first` = no account exists yet) |
| `POST /api/join` | `{code}` | `200 {quota, first, inviter}` (`quota` null = no quota; `inviter` = the admin's username, `""` for the first account). `400 bad_invite`, `429 slow_down` |
| `GET /api/kdf?username=` | | `{salt,iter}`; unknown names get a stable fake salt |
| `POST /api/register` | `{invite,username,kdf:{salt,iter},auth,wrap_master}` | `201 me`, signed in. `400 bad_invite`, `409 name_taken` |
| `POST /api/login` | `{username,auth}` | `200 me` or `401 bad_login` with `{tries_left}` (free tries left before the first lock, counted per name even for names that do not exist, so nothing leaks); `429 slow_down` |
| `POST /api/logout` | | `204` |
| `GET /api/me` | | `me` |
| `POST /api/me/password` | `{old_auth,kdf:{salt,iter},auth,wrap_master}` | `204`; every other session ends. `401 bad_login` |
| `POST /api/me/device-link` | `{id,auth,wrap}` | `201 {expires_at}` (10 minutes). Replaces the account's other open link (3.1). `409 exists` when another account's link has that `id` |
| `GET /api/me/device-link` | | `{open:bool, id?, expires_at?, used_at?}`: the state of the newest link, so the signed-in device can show "used" (polled while the QR is on screen); `id` tells it its own link from a newer one made on another of its devices |
| `DELETE /api/me/device-link` | | `204`: cancels the open link |
| `POST /api/device-link/claim` | `{id,auth}` | `200 {me, wrap_dl}`, signed in (a new session). Single use. `404 bad_device_link` for an unknown, used, cancelled or expired link, with the same brute-force counting as sign-in (per IP). `429 slow_down` |

`me` = `{user:{id,username,admin,created_at}, wrap_master, kdf, disabled, quota (bytes or null), used, bin, adding, session_id, makes_light}`
(`makes_light`: the server makes the light copies of unlocked folders, 4.8).
`used` = stored bytes of finished files (the bin included: it counts until it is gone), `bin` = the part of `used` in the bin,
`adding` = bytes reserved by uploads that are not finished. Members are shown `used` (and `adding` as "being added"); the quota
and service-cap checks count `used + adding`.

Brute force: as Commu (failed proofs counted in the database per IP, and per username for sign-in; up to 5 free, then
locks of 1, 2, 4... minutes up to 24 h per IP and 1 h per name; `429 slow_down` with `{"retry_after": seconds}` and a
`Retry-After` header, checked before the proof is tested; never log the submitted value). An IPv6 address counts as its
**/64** (both for these locks and for the rate buckets), an IPv4 address as itself. Wrong invite codes also count on one
**global** counter (locks of 1, 2, 4... minutes, at most 10) shared by `join` and `register`, so guesses spread over many
addresses are stopped too. Invite codes have 12 characters (`XXXX-XXXX-XXXX`, 30 letters, about 59 bits, drawn without
bias). The server refuses a KDF with fewer than 600 000 iterations (as the browser does). Behind nginx
`VAULT_TRUSTED_PROXY=true` makes the client address the last `X-Forwarded-For` entry, which is only safe when nginx sets
`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` and the server listens on loopback (it warns otherwise).

### 6.2 Folders, files, index

`folder` = `{id, parent ("" = top level), name, rev, open? (4.8), deleted_at?}`
`file` = `{id, folder, size (size_ct), chunks, meta, key_wrap, ext, kind, thumb (bool), light? ({id, size (plain bytes)}, 6.8), open? (the server has its key, 4.8), created_at, rev, deleted_at?}`

Every change bumps the member's `rev` counter; each row carries the `rev` of its last change, and purged rows leave a
tombstone. The browser keeps the index in IndexedDB and asks only for what changed.

| Call | Body | Result |
|---|---|---|
| `GET /api/index?since=N` | | `{rev, folders:[folder], files:[file], removed:{folders:[id], files:[id]}}`: rows changed after `rev N` (all when `since=0`), including items in the bin (they carry `deleted_at`), plus ids purged since. Read from the database in pages of 2 000 rows (keyset on `rev, id`) that are written to the client between reads, so a slow reader never holds a database connection |
| `POST /api/folders` | `{id,parent,name,open?}` | `201 folder`. `404` parent, `409 exists` |
| `PATCH /api/folders/{id}` | `{name}` | `204` |
| `PATCH /api/files/{id}` | `{meta, rev?}` | `204` (rename, or details added). With `rev`: only if the row still has that `rev`, else `409 changed` (a device that adds a song's tags in the background must never undo a rename made elsewhere) |
| `POST /api/move` | `{files:[id],folders:[id],to,auth?,keys?}` | `204`. `409 cycle` (a folder into itself or below). Into an unlocked folder (4.8): `keys` = `{<file id>: fileKey}` of every file that was locked, with `auth`; `409 keys_needed {missing:[id]}` without them, `401 bad_login` |
| `POST /api/trash` | `{files:[id],folders:[id]}` | `204`: to the bin (a folder takes everything inside with it) |
| `POST /api/bin/restore` | `{files,folders}` | `204`. Items whose folder is gone come back at the top level |
| `POST /api/bin/purge` | `{files,folders}` or `{all:true}` | `204`: gone for good now |
| `POST /api/check` | `{fps:[fp, ...]}` (up to 500; each may be an `fp` or a `src_fp`) | `{dups:{<fp>:{file,deleted,smaller}}}` for those that exist |
| `GET /api/files/{id}/chunks/{i}` | | the encrypted chunk (see 6.4 for headers) |
| `GET /api/files/{id}/thumb` | | encrypted thumbnail; `Cache-Control: private, max-age=31536000, immutable`; `404` if none |
| `PUT /api/files/{id}/thumb` | raw bytes (at most 64 KiB) | `204` |
| `GET /api/usage` | | `{used, quota, bin, adding, files, folders}` (same meaning as in `me`) |

Items in the bin are deleted for good **12 hours** after they were put there (a job runs every minute); until then
they still count against the quota (`bin`).

### 6.3 Uploads

| Call | Body | Result |
|---|---|---|
| `POST /api/uploads` | `{id,folder,size,chunks,fp,src_fp?,key_wrap,meta,ext,kind}` | `201 {id, have:[]}`; or `200 {id, have:[i...], key_wrap, meta, resume:true}` when an unfinished upload with the same `fp` exists (the browser continues it with the stored key and meta, which are bound to the id of the first attempt: it must keep using that id; the folder given last wins). `409 duplicate {file, deleted, smaller}`, `507 quota_full`, `507 service_full`, `413 too_big` (over 20 GB), `403 account_disabled`, `404` folder |
| `PUT /api/uploads/{id}/chunks/{i}` | raw chunk | `204`. Same chunk again replaces it. `400 bad_chunk` (wrong size), `503 storage_down` |
| `POST /api/uploads/{id}/finish` | `{open_key?}` | `200 file`. `409 incomplete {missing:[i...]}`. `409 keys_needed` when the folder is unlocked (4.8): the browser, when it sees that folder as unlocked too, asks again with the file's key |
| `GET /api/uploads` | | `[{id, folder, size, chunks, have, fp, key_wrap, meta, created_at}]`: unfinished uploads |
| `DELETE /api/uploads/{id}` | | `204` |

A paused member (`403 account_disabled`) can neither start an upload nor send a chunk or finish an unfinished one; the
unfinished uploads stay and continue after the account is resumed.

`size` in the `POST /api/uploads` body is the **plain** byte count; the server computes `size_ct = size + 28 * chunks` (and
refuses a `chunks` that does not equal `max(1, ceil(size / 4 MiB))`). The upload's `size_ct` is reserved against the quota from the start (shown to the member as `adding`, not as `used`).
`DELETE /api/uploads/{id}` releases the reservation at once: the browser calls it when a file is cancelled or dismissed, and at
start-up it releases reservations that never received a piece and are older than 10 minutes (half-sent uploads stay, so adding
the same file again continues). Unfinished uploads untouched for 7
days are deleted. The per-file limit is `20 * 1024^3` plain bytes (20 GiB), worded "20 GB" in the UI.

### 6.4 Reading and downloads

`GET /api/files/{id}/chunks/{i}` is the only way to read file data. Headers the browser may send:

- `X-Vault-Intent: download` when the user asked to download (single file or inside a folder zip); optional
  `X-Vault-Via: single|folder` (`folder` when the file is part of a folder or multi-file download; default `single`;
  the server ignores any other value).
- Without `X-Vault-Intent`, the read is "to open in the page".

Response headers: `Content-Length`, `Cache-Control: private, max-age=31536000, immutable` (opening) or `no-store`
(download).

**Download history** (last 10 per file, owner only): for each (session, file) the server counts the distinct chunks it
served in the last 24 h. An entry is written, and updated while the download continues, when the request carried the
download intent, **or** (files of 2 chunks or more only) when the session has been served at least 90 % of the file's chunks (then `how = "page"`,
shown as "Whole file read in the page"). An entry = `{at, device, ip, how: "single"|"folder"|"page"|"link", sent (bytes),
size (size_ct), complete (all chunks served), session_id}`. `device` is a short label from the User-Agent
("Chrome on Windows", "Safari on iPhone"). The browser marks the row of its own `session_id` as "This device".
Older entries beyond 10 are dropped; all go when the file is purged. A folder download adds an entry to every file in it.

| Call | Body | Result |
|---|---|---|
| `GET /api/files/{id}/downloads` | | `[{at, device, ip, how, sent, size, complete, this_device}]`, newest first, owner only (`404` otherwise) |
| `GET /api/downloads?limit=` | | The member's newest download entries across all their files: `[{file, at, device, ip, how, sent, size, complete, this_device}]`, newest first, `limit` 1 to 50 (default 20). `file` is the file id; the page shows its name from its own index. Same entries as the per-file history (nothing new is recorded) except `how = "page"` (a file opened, played or watched to the end is not a download; it stays in the file's own history), owner only. Entries of purged files are gone with them |

### 6.5 Admin (`404` for anyone else)

| Call | Body | Result |
|---|---|---|
| `GET /api/admin/overview` | | `{members, paused, stored, service_cap, box:{kind, total, used, price_month, currency}, files, snapshots_note, vps:{thumbs, db, free_disk}, last_backup}` |
| `GET /api/admin/users` | | `[{id, username, admin, created_at, last_seen, quota, used, bin, files, disabled, cost_month, kinds:[{kind,files,bytes}], exts:[{ext,files,bytes}]}]` |
| `POST /api/admin/users/{id}/quota` | `{quota}` | `204`. `400 quota_lower`: a quota is never lowered; `400 quota_small` (under 100 MB = 100 000 000 bytes) |
| `POST /api/admin/users/{id}/disabled` | `{disabled}` | `204`. A paused member can sign in, open, download, rename, move and delete; not add. The admin cannot pause themself |
| `GET /api/admin/invites` | | `[{code, quota, note, created_at, expires_at, used_by, used_at}]` |
| `POST /api/admin/invites` | `{quota, note}` | `201 {code, expires_at}` (7 days). Quota at least 100 MB (100 000 000 bytes) |
| `DELETE /api/admin/invites/{code}` | | `204` (cancels a waiting invite) |
| `GET /api/admin/cache` | | `{limit, used, pieces, hits, misses, max_file, free_disk, max_limit}` |
| `POST /api/admin/cache` | `{limit?, max_file?}` | `204`. `400 cache_too_big` (over 80 % of free disk), `400 cache_too_small` (under 1 GB). Lowering evicts oldest pieces first |
| `POST /api/admin/cache/clear` | | `204` |

Cost per member = `box price_month * member_stored / total_stored` (stored = files not purged, snapshots excluded). The
box price and size come from `VAULT_BOX_PRICE_MONTH`, `VAULT_BOX_TOTAL_GB`, `VAULT_BOX_KIND`. There is no way to
delete an account from the web: a stolen admin session cannot wipe the service. The service cap is
`VAULT_MAX_TOTAL_GB` (default 4500).

Items in the bin stay readable (chunks and thumbnail) until purged. A thumbnail can be added to an unfinished upload.
Ids of members are JSON numbers (`me.user.id`, admin routes); folder, file and upload ids are b64u strings.

### 6.6 Sharing by link (4.6)

For the member (session needed; `404` for a share that is not theirs):

| Call | Body | Result |
|---|---|---|
| `POST /api/shares` | `{id, kind: "file"\|"folder", root, auth, salt?, title, owner_wrap, expires_at?, items:[{file,key_wrap,meta}]}` | `201 share`. `auth` = `s_auth`; `salt` only with a password (and then `owner_wrap` holds 64 bytes, else 32); `expires_at` (ms) in the future and at most 365 days ahead, or absent for no end; at most 500 `items` per call (a larger folder sends the rest with `PUT ...items`); a file share holds one row, the shared file's. `400 bad_request` (a shared item or a file that is not the member's, not ready, not under `root`, or in the bin), `409 exists`, `409 too_many` (more than 200 shares that still stand, or more than 20 000 files in one share) |
| `GET /api/shares` | | `[share]`, newest first, the stopped and expired ones of the last 30 days included |
| `GET /api/shares/{id}` | | `share` plus `items:[file ids]` (so the browser can tell what is missing) |
| `PUT /api/shares/{id}/items` | `{add:[{file,key_wrap,meta}], remove:[file ids], title?}` | `204`. At most 500 of each per call; a row that exists is replaced. Same checks as at creation. `409 ended` when the share was stopped or has run out |
| `DELETE /api/shares/{id}` | | `204`: stopped, at once and for good (a stopped share cannot be started again; make a new link). The server forgets its rows (`key_wrap_s`, `meta_s`) at once, and those of a share that ran out within the minute; `files` then counts the rows it had |

`share` = `{id, kind, root, title, owner_wrap, has_password, salt?, created_at, expires_at?, stopped_at?, files (count), opens (count), last_open?: {at, device, ip}, sent (bytes served through it)}`.
Changing the password of the account does not touch shares. A paused member can share (it is reading).

For anyone with the link (**no session**; every answer for a share that is unknown, stopped or expired is the same `404 bad_share`):

| Call | Body | Result |
|---|---|---|
| `GET /api/s/{id}` | | `{kind, has_password, salt?}` |
| `POST /api/s/{id}/open` | `{auth}` | `200 {grant, grant_expires_at, kind, title, expires_at?, items:[{file, size (size_ct), chunks, ext, kind, thumb (bool), key_wrap, meta}]}`: only the files that pass the checks of 4.6 now. `401 bad_share_proof` with `{tries_left}` (as sign-in) for a wrong `auth`, counted like a failed sign-in per IP **and** per share (5 free, then locks of 1, 2, 4... minutes, at most 1 h per share so a stranger cannot lock a link for long); an unknown, stopped or expired share counts against the IP only (no counter is made for it); `429 slow_down` |
| `GET /api/s/{id}/files/{file}/chunks/{i}` | | the encrypted chunk, as 6.4 (`X-Vault-Intent: download` marks a save) |
| `GET /api/s/{id}/files/{file}/thumb` | | the encrypted thumbnail, `404` if none |

The two reads need the header `X-Vault-Share: <grant>`. A **grant** is `b64u(expires_at_ms(8 bytes, big-endian) || HMAC-SHA-256(server key for grants, "vault/v1/grant|" + share_id + "|" + expires_at_ms))`
(`expires_at_ms` in decimal in the MAC), valid 60 minutes and never past the share's own end, for that share only; the
page asks for a new one with `open` when it runs out. The server keeps no list of grants: every read checks the grant
and then the share and the file as in 4.6, so stopping a share ends its grants too. The server key for grants is derived
from `VAULT_SECRET` (HKDF-SHA-256, empty salt, info `vault/v1/grants`). A read with no grant, or a damaged, forged or
expired one, answers `401 bad_grant`; with a good grant, `404 bad_share` when the share no longer stands, `404 not_found`
when it stands but the file can no longer be read through it. Reads are sent with `Cache-Control: no-store`, so a
stopped share is never read again from a browser's cache.

Each successful `open` adds to the share's `opens` and sets `last_open` (`device` from the User-Agent, `ip`), and the
last 10 opens are kept for the member (`GET /api/shares/{id}` returns them as `opens_list:[{at, device, ip}]`). Reads
through a share add to the file's download history with `how = "link"` (one entry per grant and file, same rules as
6.4, with the visitor's `device` and `ip`, no session, so never "This device") and to the share's `sent` (chunks and
thumbnails). Share reads go through the cache like a member's (opening fills it, saving does not).
Rate limits: the public routes have their own buckets per IP (and the open route its locks, above); a share cannot be
listed, searched or guessed: its id has 128 random bits.

### 6.7 Activity and devices

So a member can see, at first sight, whether something happened on their account that was not them. The server writes
down what it already sees happen; it learns nothing new (no name, no content, no key). Only the member reads their
own activity: the admin routes do not expose it.

**Device.** A browser is a device. At the first sign-in the server gives it a random 256-bit token in the cookie
`vault_dev` (`__Host-vault_dev` in production; HttpOnly, Secure, SameSite=Strict, 2 years), and stores only its
SHA-256, per member: `{id, label ("Chrome on Windows"), ip (first address), first_seen, last_seen, known}`. The cookie
outlives signing out, so the same browser is the same device at the next sign-in; a browser whose cookies were cleared
is a new device. The token identifies a browser, not a person, and gives no access to anything. Every session belongs to
one device. `known` is set for the device that made the account, and for any other device only when the member presses
"It was me" from a **different** device (a device cannot vouch for itself). A device that is not known and is not the one
asking is what the app warns about, for as long as it stays unknown.

**Event.** One line per thing done: `{id, at, last_at, kind, n, files, device_id, device, ip}`.

| `kind` | Written when | `files` |
|---|---|---|
| `signin` | a session starts (sign-in, the account being made, a device link claimed, 3.1) | |
| `signin_failed` | a wrong password for a name that exists (no session, `device_id` 0) | |
| `password` | the password was changed | |
| `added` | an upload was finished | the file |
| `opened` | the first chunk of a file a session had not read in the last 24 h went out without the download intent | the file |
| `downloaded` | a download entry was written for a session (6.4, `how` `single` or `folder`) | the file |
| `deleted`, `restored`, `purged` | things were moved to Recently deleted, put back, deleted for good by the member | the files named in the request |
| `share_made`, `share_stopped` | a shared link was made or stopped (6.6) | |
| `share_opened` | someone opened a shared link (no session, `device_id` 0, the visitor's `device` and `ip`) | |
| `unlocked`, `locked` | a folder was unlocked or locked again (4.8) | |

Lines of the same member, device, kind and address less than 10 minutes apart are one line: `n` counts them, `last_at`
moves on, and `files` keeps the first 30 ids (the page shows their names from its own index). The server cannot tell a
file opened to look at it from one whose start was read for its tags or its picture: both are `opened`. Lines are
deleted after **365 days**, devices one year after they were last seen (when they hold no session), and all of it with
the account.

| Call | Body | Result |
|---|---|---|
| `GET /api/activity/summary?tz=&days=` | | `{days:[{day, n, other, alert}], devices:[{id, label, ip, first_seen, last_seen, this_device, known, signed_in}], failed:{n, last_at, device, ip}\|null}`. `tz` = the browser's offset from UTC in minutes (east positive), `days` 1 to 371 (default 371); `day` = days since 1 Jan 1970 in that offset; `n` = things done that day, `other` = those not from the asking device, `alert` = those from a device that is not known (and not the asking one) plus wrong passwords. `failed` = wrong passwords since the member last pressed "It was me" |
| `GET /api/activity?from=&to=&before=&limit=` | | `[{id, at, last_at, kind, n, files, device_id, device, ip, this_device, known}]`, newest first; `from`/`to` in Unix ms (optional), `before` = the `id` of the last line already shown, `limit` 1 to 100 (default 50) |
| `POST /api/activity/ack` | | `204`: the wrong passwords so far were seen ("It was me") |
| `POST /api/devices/{id}/known` | | `204`: "It was me". `404` for a device of someone else, `409 same_device` for the asking device |
| `POST /api/devices/{id}/signout` | | `204`: ends every session of that device (it stays in the list) |

### 6.8 Light copies (4.7)

| Call | Body | Result |
|---|---|---|
| `POST /api/files/{id}/light` | `{id (light_id), size (plain), chunks}` | `201 {id}`. The file must be finished, not in the bin, of kind `music` or `video`, and `size` at most three quarters of its own (`400 no_light`). `409 exists` when it has one; `409 busy` while another attempt received a piece in the last 10 minutes (an older one is thrown away and replaced); `507 service_full`, `403 account_disabled`, `404` |
| `PUT /api/files/{id}/light/{light_id}/chunks/{i}` | raw chunk | `204`; again replaces it. `400 bad_chunk`, `404`, `503 storage_down` |
| `POST /api/files/{id}/light/{light_id}/finish` | | `200 file` (with `light`, and a new `rev`). `409 incomplete` |
| `GET /api/files/{id}/light/{light_id}/chunks/{i}` | | the locked chunk; `Cache-Control: private, max-age=31536000, immutable`; kept in the disk cache like any chunk that is opened |

Reading a light copy writes `opened` in the activity (6.7) like reading the file, and nothing in the download history.
Unfinished light copies untouched for 24 hours are deleted.

### 6.9 Unlocked folders (4.8)

| Call | Body | Result |
|---|---|---|
| `POST /api/folders/{id}/unlock` | `{auth, name, keys:{<file id>: fileKey}}` | `204`. `name` = the folder's name sealed as an unlocked one; `keys` of every file at any depth, Recently deleted included (body up to 8 MB). `401 bad_login`, `429 slow_down`, `409 keys_needed {missing:[id]}`, `404`. Nothing changes unless all of it is right |
| `POST /api/folders/{id}/lock` | `{name}` | `204`. `name` sealed as a locked one. Folders below that were unlocked on their own are locked too. `409 inside_unlocked` when a folder above it is unlocked |
| `GET /api/files/{id}/plain` | | the song or video itself, unlocked by the server as it is sent, with byte ranges (`206`). `404` unless the file is in an unlocked folder and of kind `music` or `video`: nothing else is ever sent unlocked |
| `GET /api/files/{id}/light/{light_id}/plain` | | the same for its light copy |

Plain answers have a `Content-Type` from a fixed list of sound and video types (by `ext`, else `application/octet-stream`),
`Content-Disposition: attachment`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private,
max-age=604800` and an `ETag`. They count as reads like the chunks they are made of (6.4, 6.7). Saving, sharing, zips and every other
viewer keep reading the locked chunks. Signing out answers with `Clear-Site-Data: "cache"`.

## 7. The browser's file reader (service worker)

Previews and downloads go through the service worker, so a file is never held whole in memory:

- The page gives the worker `{fileId, fileKey (non-extractable CryptoKey), size, chunks, type, name}` with a random
  token (`postMessage`); the worker forgets it after 10 minutes without use (the page renews it while open).
- `GET /stream/<token>/<name>` (same origin, never reaches the server) answers ranged requests (`206`) by fetching and
  decrypting only the chunks it needs. `?dl=1` answers with `Content-Disposition: attachment`, and the worker sends
  `X-Vault-Intent: download` on its chunk requests.
- Responses carry `Content-Security-Policy: sandbox; default-src 'none'` (PDFs excepted, which the browser's own
  viewer would need; Vault uses PDF.js so the sandbox holds) and a `Content-Type` from a safe list: an HTML or SVG file
  is never served as a page.
- Folder and multi-file downloads are streamed by the page into one `.zip` (zip.js, ZIP64) served through the worker.
  Names inside the zip are cleaned (no `/`, `\\`, control characters, `.` or `..` as a segment; duplicates become `name (2).ext`).
- To play a light copy (4.7) the page adds `{light: light_id}`, with the light copy's own size and number of chunks: the
  worker then fetches 6.8's chunks and opens them with their own AAD. Never together with `share`.
- For a visitor of a shared link (4.6) the page registers files the same way with `{share: share_id, grant}` added: the
  worker then fetches `/api/s/<share_id>/files/<file>/chunks/<i>` with the `X-Vault-Share` header. The page renews the
  grant in the worker before it runs out.
- `{op:'clear-all'}` (no token): the worker forgets every registration of the member and every unlocked chunk. The page
  sends it, and stops all renew timers, whenever the device is wiped: sign-out, a `401`, or a different member signing
  in. Registrations of a shared link stay (they hold no key of the member's), so a visitor page open in another tab
  only fetches its chunks again.
- File names put into addresses and headers are first repaired (`toWellFormed`), because a lone surrogate would make
  `encodeURIComponent` throw.

## 8. What the server enforces

- Every route needs the session except `state`, `join`, `kdf`, `register`, `login`, `device-link/claim` and the four
  `/api/s/...` routes of 6.6 (which need the share's proof or a grant instead). A member only ever sees their own
  rows (`404` for anything else, never `403`).
- Body size limits, per-IP and per-user rate limits, CSRF header on mutations, strict security headers
  (`Content-Security-Policy` without `unsafe-inline`, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`).
- Quotas (6.3), the 20 GB file limit, the service cap, and the paused flag, all checked when an upload starts.
- Admin routes check `admin` from the session, not from the request.
- Never log request bodies, proofs, tokens, cookies, query strings, file names (the server has none) or full IPs in the
  access log: addresses there are shortened to IPv4 /24 and IPv6 /48; only brute-force records name the whole address.
  Share ids are in paths: the access log writes `/s/…`, `/api/s/…` and `/api/shares/…` instead.
- File keys are accepted only for files in an unlocked folder, or one being unlocked, and with the password's proof (4.8, 6.9),
  except for a file the member just added there.
- Every request has its own read and write deadline (30 s for JSON routes; minutes for chunk transfers; the index and
  static files a little more), set with `http.ResponseController` on top of the server-wide limits.
- The data folder is created `0700`, an existing one is chmod-ed to `0700` at start, and the process runs with
  `umask 077`, so the database, its WAL, thumbnails and cache are private to the service user. The SFTP key file must
  not be readable by everyone (the server refuses to start with it) and should not be readable by the group (warning).
