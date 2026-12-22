# End-to-end tests (Playwright)

Real binary, real browser, real files on a temporary disk. Nothing here touches a real server or Storage Box.

```
make build                 # from the repo root: builds web/ and ./vault
cd e2e
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec playwright install chromium firefox     # browsers (no root needed)
pnpm test                                         # all projects
pnpm exec playwright test --project=chromium-desktop tests/auth.spec.ts
E2E_WEBKIT=1 pnpm test                            # adds iPhone 14 on WebKit (needs `playwright install-deps webkit`, root)
```

Each spec file starts its own `vault serve` (random port, fresh data directory, `dir:` storage, dev mode) through
`withServer()` in `support/app.ts`, and runs its tests in order against it. `vault invite` makes the first-account code,
exactly like on a real server. Projects: `chromium-desktop`, `chromium-mobile` (Pixel 7), `firefox-desktop`, and
`webkit-mobile` (opt-in).

## Written and running

| Spec | Covers |
|---|---|
| `auth.spec.ts` | setup screen, weak-password gate, wrong setup code, first admin, reload keeps session, sign out and back in, restart, wrong password with tries left |
| `lockout.spec.ts` | five failures pause sign-in, the pause survives a reload |
| `invite.spec.ts` | admin creates an invite in the UI, second person joins from the link with the promised space, single use, bad code, cancel |
| `settings.spec.ts` | every section, preference persists, change password (wrong current, new works, old fails) |
| `shell.spec.ts` | sidebar vs tab bar, routes, 13 px minimum, no sideways scroll, focus ring |
| `security.spec.ts` | CSP and headers, caching rules, SPA fallback, CSRF header, 401/404 on private routes, kdf shape |
| `preview.spec.ts` | every kind of file added through the UI and opened again: text, code, JSON tree/raw, a 100 000-row CSV (virtual table), markdown and HTML that never run, SVG as a picture, Word (download only), PDF (pages, rail, own password), ZIP (listing, entry open, entry download, own password), gallery photo (real file, arrows, details with the date taken), HEIC converted, music tags, video start and seek (Chromium reports the service worker's piece requests), a 51 MB text file refused without reading a piece, a damaged piece, storage unreachable and Try again, disk cache filled by opening and untouched by a download |
| `viewer-keys.spec.ts` | ten quick ArrowRight presses land on the eleventh file, also with the focus on a viewer button, and not while typing in a field |
| `gallery-music.spec.ts` | Photos by month from the date taken, filters, selection (checkbox on a computer, long press on a phone), delete and undo, gallery from Photos, a folder as a playlist: play, next, shuffle, repeat, queue, keeps playing across screens, Media Session; phone mini player and full screen |
| `music-data.spec.ts` | what music costs in mobile data (Chromium): listing it reads no song, playing one reads only that one, the next is fetched near the end |
| `light-copies.spec.ts` | a song gets its light copy while it is added; a phone plays only that one (a third of the data, title and cover kept) and the switch goes back to the original at the same place; Settings makes them for older songs; the same for a video where the browser has an H.264 encoder. `E2E_SHOTS=<folder>` keeps pictures of the screens |
| `unlocked-folders.spec.ts` | a folder made unlocked: its song plays from the server by byte ranges (how much it reads is printed), the server makes its light copy; unlocking asks for the password (a wrong one is refused), locking takes the keys back, moving a file in asks too and Undo locks it again |
| `m4a-tags.spec.ts` | a long M4A shows its title, artist and cover, with its details at the start or at the end of the file |
| `compress.spec.ts` | the make-smaller dialog (sizes, comparison, levels), High result smaller with its badge, date kept and no EXIF in the download, the original refused afterwards (`src_fp`), Keep originals, Remember my choice, the two settings that skip the dialog, the video panel (levels or the plain message) |
| `admin-dialogs.spec.ts` | admin tiles and cards, invite dialog (100 MB minimum, full link, copy, single use, cancel), members' costs add up to the box price, raise space (never lower), pause and resume (cannot add, can open), admin cannot pause themself, 404 for members, cache size rules and Clear cache, phone cards |
| `admin-cap.spec.ts` | a Vault at its limit: members are told, the admin page shows the banner (server started with a tiny cap) |
| `offline-pwa.spec.ts` | manifest and icons, service worker control, stream route never reaches the server and nothing private is cached, the app opens offline from what the device remembers (Chromium), install prompt, iPhone Add to Home Screen steps |
| `files.spec.ts` | nested folders and breadcrumbs, rename (ending fixed, same-name clash), move by dialog and by drag, a folder cannot go inside itself (also refused by the server), delete to Recently deleted with the 12 h wording, restore (also when the folder is in the bin too), Delete now and Empty now ask first, tombstones, search with folder path and chips, grid/list, selection (checkbox, shift range, select all, Escape, Delete key), context menu, reload from the copy on the device, a second device after focus, a paused member (can tidy, cannot add) |
| `upload.spec.ts` | a small file is ciphertext on the server (+28 bytes), a 12 MiB file round trip by sha256, thumbnail for a picture, duplicates (name, bin), same-name Keep both / Cancel, a dropped folder keeps its structure, 20 GB gate (UI and API), connection drop and offline (Paused, carries on), closing the tab mid-way then adding again sends only the missing pieces, leave prompt (and no prompt for a download), space limit and Add what fits, paused member, the panel on a phone |
| `downloads-history.spec.ts` | single download bytes, Details history (Complete, Partial, This device, other device, how), owner only (404), folder as one ZIP64 with every file, "Whole file read in the page", disk cache fills on opening and never on a download, last 10 kept |
| `device-link.spec.ts` | sign in on another device with a QR code: the code on screen is decoded from a screenshot (also at 75 %) and signs a fresh browser in with the names readable, "Copy link" gives the same link, the fragment leaves the address bar and is kept nowhere, no request carries the code's secret, the master key or the password (and neither does the server's disk or log), the code works once, closing the dialog cancels it, an expired code is refused with the message, a wrong password asks nothing of the server, a browser signed in as someone else asks first (Vault already open in that tab), the entry in Settings and More, not offline |
| `share.spec.ts` | sharing by link: a photo shared from the item menu opens in a browser with no account and saves the same bytes; the tile's mark and Share showing the link it has; a folder with a subfolder (enter, open a file, Save all as one zip with names and bytes); a file added to the folder reaches the visitor once the member's page caught up; a file moved out or deleted is refused at once (and leaves the visitor's list); a password (wrong with tries left, then right); a link that ran out and one stopped from Shared links while open say "This link no longer works"; the link opened while signed in as another member; the public routes without a grant, with a forged one, with another share's; nothing the server receives, stores or logs holds the link's secret, the password, the link's key, a file key or a name |
| `zero-knowledge.spec.ts` | the server's disk, database, WAL, thumbnails, stored pieces and log hold no name, folder name or content; ids, sizes, ext and kind only; sharing the folder by link (with a password) adds nothing readable; wrong password gets nothing; changing the password keeps every file readable |

How the folder drop is tested: a real operating-system drop cannot be scripted, so `dropTree()` in `support/vault.ts` dispatches the
same drag events with the same `webkitGetAsEntry()` entries a browser gives (folders read entry by entry); the app and
react-dropzone run unchanged. Downloads use the browser's own download event; folder zips use the in-memory path by
removing `showSaveFilePicker`, then are read with `support/zip.ts` (ZIP64).
Run your own copy of the binary with `E2E_BIN=/path/to/vault` and your own report folder with `--output=` so two runs on
one machine do not disturb each other.

## Planned (`test.fixme`, visible in the report)

`preview`, `gallery-music`, `compress`, `admin-dialogs`, `offline-pwa`: each file lists
its cases. Fixtures in `fixtures/make.ts` and `fixtures/more.ts` (EXIF dates and GPS, noisy 4000 px JPEGs, a HEIC sample in `fixtures/files/`, WebM and MP4 and MP3 with tags through ffmpeg, encrypted PDF through Ghostscript, deflated and password ZIPs through `zip`) build valid files in code: `png(w,h)`, `jpeg`, `mp3`, `mp4` (needs ffmpeg,
else null), `pdf`, `zip`, `csv`, `json`, `markdown`, `text`, `code`, `unknown`, `randomFile(12 MiB)` (three chunks) and
`duplicatePair()`.

## Browser differences

- Playwright reports the service worker's own network requests only in Chromium, so piece-request assertions run there.
- Playwright's offline switch does not stop the service worker's requests in Firefox, so the "cannot reach the files" part runs in Chromium only.
- Chromium needs a real touch for long presses (`longPress()` in `support/media.ts`).

## Cannot be checked here

Real phones (Home Screen install on iPhone, lock-screen music controls, camera roll picker), Safari/WebKit without root,
HEVC and HEIC photos from a real iPhone, the real Hetzner Storage Box over SFTP, nginx in front, network drops on mobile.
