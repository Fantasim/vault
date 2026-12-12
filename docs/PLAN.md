# Vault: the plan

Updated 9 December 2026 with Louis's answers. Nothing below is built yet.
Mockup (30 screens: overview, design system, computer, phone): https://claude.ai/artifact/TQE12aGXjwcUa41ifdMaQU (sources in `docs/mockup/`, shared rules in `docs/mockup/SPEC.md`).

## 1. What we build

A private file vault for family and friends at **files.arysociety.com**:

- **Locked in the browser.** Every file is encrypted there before upload; only the member's password opens it.
- **Invite only.** The first account is the admin, and only the admin invites.
- **Quotas.** Each invite sets the member's space; it can be raised, never lowered.
- **Duplicates refused.** Same content, same member: refused.
- **Previews in the page.** Photos, videos, music, PDF, text, code, markdown, JSON, CSV, inside ZIPs.
- **Make photos and videos smaller** (optional, on the device, with a before/after comparison).
- **Disk cache** on the server for recently opened files, sized by the admin; downloads are never cached.
- **Download history:** the last 10 downloads of each file, visible to its owner.
- **Admin page.** Usage per member, file types, costs, where the files are kept, cache size and use.

## 2. Decisions already made (your answers)

| Topic | Decision |
|---|---|
| Duplicates | Per member, content only (keyed fingerprint: the server cannot tell two members hold the same file) |
| Password | One password, like Commu: it signs in and unlocks |
| Folders | Nested folders; moving files and folders is a database change only (instant) |
| Sharing | None for now, no public links |
| Sizes | 20 GB per file at most; quotas free-form, 100 MB minimum; admin unlimited; a hard cap on the whole service |
| Thumbnails and previews | Small thumbnails only (320 px, ≈ 12 KB), on the VPS, not counted in quotas. No big previews: the gallery and viewers open the real file |
| Disk cache | Locked pieces of opened files kept on the VPS disk, LRU, size set by the admin (100 GB to start); downloads never cached (6d) |
| Big files | Text, code, JSON, CSV and photos open in the page up to 50 MB; above that, download only (6d) |
| Download history | Last 10 downloads per file, shown only to the file's owner (6d) |
| Storage | **One Hetzner Storage Box** (BX21, 5 TB) with daily snapshots kept 7 days (6.2) |
| Adding | **Browser only**, no import tool |
| Password | **Chosen freely**, accepted only if at least 16 characters and rated Very strong by zxcvbn-ts (6b) |
| Smaller photos and videos | Optional, in the browser, before locking, with before/after (6c) |
| Post-quantum HTTPS | After v1, by upgrading the server's OpenSSL to 3.5 (covers Commu too) |
| Admin | Pause and resume an account (it can still view and download), raise quotas, usage, file types, cost per member and in total. No account deletion, no ending sessions |
| Bin | 12 hours, then gone |
| Extras | ZIP listing, photo and video gallery, music playlist, drag and drop (folders too), Home Screen app |
| Audience | Family and friends: Commu's look, large text, plain words |

## 3. Build or adopt?

I checked the two open-source products closest to this:

- **CryptPad**: encrypted, invite links, per-user quotas, admin panel. But it is an office suite with a drive; files sit on the server's disk only, and previewing video, code or archives is weak.
- **Ente**: encrypted, replicates across 3 S3 buckets. But it handles photos and videos only, and self-hosted quotas are set with SQL.

Neither fits, so we build: a thin app of our own, with the heavy lifting done by well-known libraries (section 5).

## 4. How it fits together

```
 Browser (React app + service worker)            VPS (Go, one binary)              Storage
 ─────────────────────────────────────          ─────────────────────────        ───────────────────
 password ─► keys (WebCrypto)                    API: auth, folders, uploads       Hetzner Storage Box   
 file ─► 4 MiB chunks ─► AES-GCM ─► upload ───►  quotas, dedup, admin       ───►   (see section 6)
 preview ◄─ decrypt only the chunks needed ◄───  storage client             ◄───
                                                 SQLite: accounts, index,
                                                 wrapped keys, thumbnails,
                                                 disk cache of pieces
```

- **Encryption.** WebCrypto only: no crypto library to trust, the browser's own code. No well-known JS library does
  *seekable* streaming encryption (age/typage, for example, decrypts front to back only), and seeking is needed to
  jump around in a video. So files use a small, documented chunk format (independent AES-256-GCM chunks, the same
  idea as Google Tink's streaming AEAD), written up in `docs/PROTOCOL.md`.
- **Opening a file.** The page asks the service worker for "bytes X to Y". The worker fetches and decrypts only
  those chunks, so a 4 GB video starts at once and can be scrubbed. PDF.js and zip.js read the same way.
- **Duplicates.** A fingerprint of the content, keyed with the member's own key, is checked *before* the upload
  starts.
- **Safety.** One Storage Box with daily snapshots (section 6). The database (it holds every file's wrapped key: without it no file can
  be opened) is copied every night, encrypted, next to the files.

## 5. Tech stack

Picked for being widely used, actively maintained (checked on npm today) and well documented.

**Frontend: React 19 + TypeScript 7 + Vite 8**

| Area | Library (version) | Why |
|---|---|---|
| UI kit | shadcn/ui on **Base UI 1.9** + **Tailwind 4.3** | Accessible components we own as source; themed with Commu's colours and sizes |
| Icons, toasts | lucide-react, sonner | shadcn defaults |
| Data and state | **TanStack Query 5**, TanStack Router, zustand 5 | Server cache with retries; typed routes; tiny UI store (selection, uploads, player) |
| Long lists | **TanStack Virtual 3** | Folders with thousands of photos stay smooth |
| Drag and drop | react-dropzone 20 (+ p-queue 10 for the upload queue) | Handles dropped folders on every browser |
| Gallery | yet-another-react-lightbox 3.33 | Zoom, swipe, keyboard, video slides, thumbnails strip |
| Video and music | **Video.js 10** | One player that looks the same everywhere (Mux-backed rewrite, stable since Oct 2026) |
| PDF | **PDF.js 6.5** (Mozilla) | Same rendering on every browser, iPhone included; reads by byte range |
| Text, code, JSON | **CodeMirror 6** (read-only) | Shows huge files smoothly, folding JSON, search, 100+ languages loaded on demand |
| Markdown | markdown-it 15 (raw HTML off) + **DOMPurify 3.5** | The standard safe pair |
| CSV | Papa Parse 5.7 + TanStack Virtual | Real CSV parsing, big tables |
| ZIP | **zip.js 2.25** | Lists and opens entries by random access: no need to download the whole archive |
| HEIC photos | heic-to 1.6 (libheif in WASM, loaded only when needed) | Chrome and Firefox still cannot show HEIC |
| Music tags, covers | music-metadata 13 | Title, artist, album and cover from the file itself |
| Smaller videos | **Mediabunny 1.66** (WebCodecs, hardware encoding) | Resize, re-encode, trim a 5 s sample for the comparison; Remotion moved to it |
| Smaller photos | The browser's own encoder (`OffscreenCanvas.convertToBlob`, JPEG) | No library at all; ExifReader 4.57 reads the date taken first |
| Before/after | react-compare-slider 4 | The standard comparison slider |
| Password strength | zxcvbn-ts 4.3 (+ French word list) | Estimates guesses; gates the password |
| Home Screen app | vite-plugin-pwa 2 (Workbox) | Manifest, icons, service worker build |
| Local key storage | idb 8 | IndexedDB without the boilerplate |

Heavy viewers (PDF.js, CodeMirror, Video.js, HEIC) load only when such a file is opened.

**Backend: Go 1.25** (same toolchain as Commu)

| Area | Library | Why |
|---|---|---|
| HTTP | standard library `net/http` | Built-in routing, as Commu |
| Database | SQLite (`modernc.org/sqlite`) + **sqlc** (typed queries) + **goose** (migrations) | No hand-written SQL plumbing |
| File storage | **pkg/sftp** to the Storage Box | The standard Go SFTP client, behind a small interface (S3 could be added later) |
| Rate limits | `golang.org/x/time/rate` | Official extended library |

**Tests:** Go tests, Vitest for the browser crypto, **Playwright** for real-browser runs (upload, preview, gallery).

**Supply chain:** 42 `@tanstack` packages were briefly hijacked on npm in May 2026, so we use exact versions, a
committed lockfile, pnpm with install scripts off, and an audit in the deploy script.

### Adding a viewer later (Office files, other archives)

Files are stored as the original bytes, locked piece by piece, and the server never converts them. A new viewer is
browser code that reads the unlocked bytes, so it works on files uploaded long before it existed: no re-upload, no
migration. The extension is already stored for every file. The one gap is thumbnails, which are made on the device at
upload: for older files the app makes the missing thumbnail the first time the file is opened (or in a background pass
from a signed-in device) and uploads it locked. Because the server can't read content, Office viewers must run in the
browser, which is why they are not in v1.

### Why React and not Preact

Preact 11 is now stable and runs most React libraries through `preact/compat`, saving about 40 KB. But every
library above is built and tested against React; with Preact we would be the ones testing the combinations. The
weight that matters is PDF.js and CodeMirror, which load only when needed, and the app is cached on the device after
the first visit. **Recommendation: React.** Switching later is a build alias, not a rewrite.

## 6. Where the files live, and what it costs

Prices checked on 8 December 2026, **excluding VAT**. You already have several TB, so everything below is sized
for 1 to 20 TB.

### 6.1 What we pay for

| Item | Where | Cost |
|---|---|---|
| **The files** (encrypted) | Paid storage: the only real cost, see 6.2 | depends on TB stored |
| Database, thumbnails | The VPS you already have | €0 extra |
| Traffic (uploads, viewing, downloads) | Free in every option below (B2: free up to 3× what is stored each month; Hetzner: unlimited) | €0 |
| Storage API calls | Free at B2 and Hetzner | €0 |

So the bill is **almost exactly "price per TB × TB stored"**. Quotas count encrypted bytes, which are 0.0007 % bigger
than the originals: negligible.

### 6.2 The options for the files

Only reliable, well-known companies, files ready instantly (no waiting):

| Option | How it is billed | 0.5 TB | 2 TB | 4 TB | 8 TB | 15 TB |
|---|---|---|---|---|---|---|
| **A. Backblaze B2**, 1 copy | $6.95 per TB actually stored, by the byte | $3.50 | $14 | $28 | $56 | $104 |
| **B. One Hetzner Storage Box**, 1 copy | the smallest box that fits: 1 TB €3.20 · 5 TB €10.90 · 10 TB €20.80 · 20 TB €40.60 | €3.20 | €10.90 | €10.90 | €20.80 | €40.60 |
| **C. Two Hetzner Storage Boxes**, 2 copies (Falkenstein DE + Helsinki FI) | twice B | €6.40 | €21.80 | €21.80 | €41.60 | €81.20 |

(Dollars and euros are close enough here to compare directly.)

**How to read it:**

- **B2** spreads every file across 20 machines (17 data + 3 repair pieces) and publishes a durability of
  99.999999999 %: the most robust single copy. You pay for exactly what is stored, so it is cheapest while you are
  small, and every extra TB costs $6.95.
- **A Storage Box** is one Hetzner server with its disks in RAID: a dying disk is fine, but a badly failing server
  could lose what is on it, and Hetzner publishes no durability figure. It comes in fixed sizes (you pay for the box,
  full or not; it can be resized later), costs **€2–3.20 per TB when full**, has unlimited traffic, and is reached over
  SFTP rather than S3 (the Go server handles that with `pkg/sftp`).
- **Two boxes in two cities** cover a failed box and even a lost datacenter. Per TB it is twice B, **€4–6.40 when
  full**. Against B2 it depends on how full the boxes are: at 2 TB in 5 TB boxes, B2 is cheaper ($14 against
  €21.80); at 4 TB they are cheaper (€21.80 against $28), and the gap grows with every TB, since each further TB costs
  about €4 with two boxes against $6.95 at B2. The only extra code is "write to both, read from either".

**Chosen: B, one Storage Box** (Louis, 9 Dec). Start with **BX21 (5 TB, €10.90 a month)**, or the box that fits the
TB you have today; a box is upgraded in place without moving files.

**Snapshots are included**, free on every box: BX11/21/31/41 keep up to 10/20/30/40 automatic snapshots (plus as many
manual ones). Plan: one a day, kept 7 days. A snapshot takes no space when made and grows only with what changes
afterwards; Vault never rewrites a stored piece, so the cost is just deleted files lingering a week. They protect
against a mistake (a bug that deletes, a bad cleanup), **not** against losing the box: they live on it. Hetzner
docs: docs.hetzner.com/storage/storage-box/snapshots.

### 6.3 What stays on the VPS

The VPS has 269 GB free today. It keeps the **database** (a few hundred MB, copied every night, encrypted, to the
storage) and the **thumbnails** (about 30 KB per photo or video: 1 million files ≈ 30 GB).

**No big previews** (Louis, 9 Dec): thumbnails are 320 px on the long side, ≈ 12 KB (100 000 photos ≈ 1.2 GB).
The gallery opens the original from the box, showing the blurred thumbnail while the pieces arrive.

### 6.4 Moving your existing TB in

Through the browser (Louis, 9 Dec). Contabo gives about 100 Mbit/s, so at best ≈ 1 TB a day, usually limited by the
home upload speed. Uploads resume after a cut (add the same files again), and dropped folders keep their structure.
Making photos and videos smaller first can cut the volume a lot. An import tool stays possible later.

### 6.5 Ruled out

- **Stacking free tiers:** the safe ones total about 35 GB; Google Drive's and Dropbox's API terms forbid it.
- **Google One:** €9.99 for 2 TB after the offer (≈ €5/TB, more than a Storage Box), personal use only, and
  Google can read Drive files.
- **Cold archive** (AWS Glacier ≈ $1/TB, OVHcloud tape ≈ €1.30/TB): files take hours, up to 48 h, to come back.
- **Cloudflare R2** ($15/TB), **Wasabi** ($7.99/TB, 1 TB minimum), **Contabo Object Storage** (≈ €10/TB, throttled to
  10 MB/s): more expensive or slower for the same job.

## 6b. Security: quantum computers and the password

**Files are post-quantum safe by design.** Quantum computers break public-key cryptography (RSA, elliptic curves);
the vault uses none: sharing by link, added on 11 Dec 2026 (PROTOCOL 4.6), is symmetric too, its key travels inside
the link. Everything is symmetric: AES-256-GCM with random 256-bit keys
(Grover's algorithm at best halves it to ≈128 bits, still the quantum-safe bar; NSA CNSA 2.0 requires AES-256 for
this reason), HKDF and HMAC in their SHA-512 versions (free, matches CNSA 2.0), and PBKDF2. Sharing between accounts
(no link to pass on) would need public keys, and would use ML-KEM.

**In transit:** Chrome 131+, Firefox 132+ and Safari 26 already use hybrid post-quantum HTTPS (X25519 + ML-KEM).
The server's nginx uses OpenSSL 3.0.13, which cannot, so connections fall back to classical. **Decided:** upgrade
the server's OpenSSL to 3.5 or later after v1 (covers Commu too). A recording broken by a future quantum computer would only expose the password-locked
master key, never file contents, so this is cheap insurance, not urgent.

**The password is the real lock.** To even start guessing, an attacker needs the database (or broken recorded
traffic); guessing against the live server is blocked by lockouts. Offline, PBKDF2 at 600 000 rounds allows an
estimated ≈20 000 guesses per second per top gaming GPU.

Members **choose their own password** (Louis, 9 Dec). Vault accepts it only when it has at least 16 characters and
zxcvbn-ts estimates at least 10^20 guesses ("Very strong"): about 160 years for a million top GPUs, far more for
anyone real. Four or five unusual words with spaces get there and are easy to type. The meter shows five levels; the
button stays off below Very strong. A checkbox at sign-up confirms that nobody can reset it.

**UX:** typed once per device (keys then stay on the device, non-extractable, as in Commu). The password-manager hint
is set. Changing it relocks only the master key: instant.

## 6c. Making photos and videos smaller

Optional, decided per batch when adding ("Ask each time" by default; Settings can make it "Always keep originals" or
"Always make smaller").

- **Photos:** decoded (HEIC via heic-to), resized and re-encoded to JPEG by the browser itself. Levels: High (3840 px,
  quality 85, recommended), Medium (2560 px, 80), Small (1920 px, 75). If the result is not at least 20 % smaller,
  the original is kept (iPhone HEIC is already compact). The date taken is read first (ExifReader) and kept by Vault;
  location and camera details are dropped.
- **Videos:** Mediabunny over WebCodecs (hardware encoder): 1080p (recommended) or 720p, sound and date kept. Hidden
  on browsers without WebCodecs encoding.
- **Before/after:** photos on a slider at 100 % zoom; videos as a 5-second sample from the middle, played side by
  side, with the size estimated from the sample.
- **Duplicates:** the fingerprint of the original is stored too, so adding the original again later is refused.
- Originals never leave the device when made smaller.

## 6d. Disk cache, big files, download history

Added 9 Dec at Louis's request.

**Disk cache.** The VPS keeps the locked 4 MB pieces it has fetched from the Storage Box, so reading them again
(seeking in a video, reopening a PDF, a CSV, a ZIP listing) does not go back to the box. What goes in and out:

- In: only pieces read to *open* something in the page. **Downloads never add to the cache and never refresh it**
  (they use it read-only if the pieces happen to be there), so a 20 GB download cannot push everyone else out.
- Out: least recently used first; a file deleted for good is purged at once. Files over 1 GB are streamed straight
  through and never cached (admin can change that limit).
- Size: set by the admin in the admin page. Default 100 GB, can go up or down, minimum 1 GB, maximum 80 % of the free
  disk (268 GB free today, so 214 GB). The page shows used space, hit rate and a "Clear cache" button.
- Safe by construction: it only holds ciphertext, so a copy of the disk reveals nothing, and it is never backed up (it
  can always be rebuilt). Thumbnails are separate and permanent.
- Built small: a directory of piece files plus one SQLite table (piece id, size, last used) in the database we already
  have, about 150 lines of Go. The well-known Go cache libraries keep data in memory, not on disk.
- Honest benefit: the box is in the same region, so the cache mostly saves seek latency, repeated reads and box hiccups,
  not bandwidth. It costs VPS disk, which is why the admin sets the size.

**Big files.** Text, code, markdown, JSON, CSV/TSV and photos open in the page up to **50 MB**. A 1.2 GB CSV shows
"too large to scroll through, download it", with no partial peek. Such files are never read for viewing, so they never
enter the cache. Video, music, PDF and ZIP listings have no limit (read piece by piece).

**Download history.** For each file the server keeps its last 10 downloads: when, who, device (from the browser's
identification), IP address, whether it was complete or cut at some percentage, and whether it was a single file or
part of a folder download. It shows in the file's Details, to its owner only; the admin cannot see names, so sees
nothing per file. A folder download adds an entry to every file in it. Removed when the file is deleted for good.

The server decides what counts as a download from what it sent: a session that receives all or most pieces of a file
within a day, or that the app marks as a download, is recorded whatever the client claims. Opening a preview is not a
download unless the whole file was read. Stored in one table (file, member, time, address, device, bytes sent, how)
trimmed to 10 rows per file.

## 7. Plan of work

1. **Core:** accounts, invites with quotas, admin roles, folders, encrypted upload with resume, duplicate check,
   storage (section 6), download with history, bin, quotas and hard cap. Go tests.
2. **Viewing:** disk cache, size limits, service-worker streaming, gallery, Photos view, video and music player, PDF, code, text, JSON,
   markdown, CSV, ZIP, HEIC.
3. **Smaller and admin:** make smaller with before/after; admin page with members, quotas, pause, file types, costs,
   storage used, invites.
4. **Polish and ship:** drag and drop, Home Screen app, Playwright tests, deploy to `files.arysociety.com` with
   Commu's deploy script, nightly encrypted DB copy, snapshot schedule on the box.

### Size of the build (estimate, 9 Dec)

Our own code: about 11 000 lines of Go and 26 000 of TypeScript/React (37 000), plus about 17 500 of tests
(Go 9 000, Vitest and Playwright 8 500): roughly 55 000 lines, give or take 30 %. Commu is about 20 000 for comparison.
Excluded: generated code (sqlc, Tailwind), docs, mockup. Libraries we run but don't write, measured: about 3.7 million
Go lines (SQLite and its C runtime, machine-translated, one platform compiled), about 140 000 of `x/crypto` and
`x/net`, and about 1.25 million shipped JS lines across the planned npm packages (duplicate builds included), plus a
26 MB WebAssembly HEIC decoder. We write about 1 % of what runs.

## 8. Decided, and still open

Decided: **React**, **PBKDF2** like Commu, **file extensions visible** to the server for the admin's file-types view,
**one Storage Box**, **browser upload only**, **free Very strong password**, **thumbnails only**, **make smaller
with before/after**, **post-quantum HTTPS after v1 via OpenSSL 3.5**.

Assumed in the mockup (say if wrong):

1. Box size BX21 (5 TB): depends on how many TB you have today.
2. A paused account can still rename, move and delete (it only can't add).
3. Smaller photos keep their date but drop location and camera details.
4. Music is one list of every track, with a box to find one (no playlists in v1; until 12 Dec 2026 each folder
   was a playlist card, dropped because the card only repeated the folder's name).
5. A Photos view (everything by date) besides folders.
6. Interface in English only.
7. Cache: 100 GB to start, files over 1 GB not cached, maximum 80 % of free disk.
8. Download history keeps the full IP address (family service); entries show only to the owner.
9. A file over 50 MB of text is download only, with no "first rows" peek.

## Sources

Versions checked on the npm registry, 8 December 2026. Free tiers: provider pricing pages (R2, B2, Oracle, GCS,
Tigris, Filebase), Google Drive API terms, Dropbox developer terms. Preact 11 status: preactjs.com and npm. shadcn
Base UI default: ui.shadcn.com changelog, July 2026. Video.js 10 GA: mux.com blog, November 2026. HEIC in Chrome:
caniuse.com/heif. age (typage) is streaming but sequential: github.com/FiloSottile/typage. TanStack npm incident:
tanstack.com blog, May 2026.
