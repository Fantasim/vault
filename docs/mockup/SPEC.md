# Vault mockup: shared spec for every artboard

Canvas root: /tmp/claude-1000/s/132745484054/scratchpad/mock  (files go in `project/`).
Format: Design canvas `.dc.html` (rules: SKILL.md skeleton + format.md, already in context). Static mockups:
no handlers needed, but real `<button>`, `<a href="#">`, `<input>` + `<label>`, `aria-label` on icon-only buttons,
SVG decor `aria-hidden="true"`. Every non-void element closed, every attribute double-quoted. `{{hole}}` = dotted
lookup into renderVals() only. Always include the `<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":W,"height":H}}'>`
block with `class Component extends DCLogic { renderVals() { return {...}; } }`. Repeated rows may use `<sc-for>`
(set `hint-placeholder-count`), or plain literal markup (preferred for copy people may retype).
Head line `<script src="./support.js"></script>` exactly. `<helmet><style>` only: `body{margin:0;background:#0B110E}`
and `a{color:#7FE0B2}a:hover{color:#A6F0CB}`. Everything else inline `style="…"`.
No emoji anywhere (use inline stroke SVG icons, lucide-style, 24 viewBox, stroke-width 2, round caps).
No fake phone status bars. Never `100vh`. Inputs need a stable unique `id` (prefix with the artboard name, e.g. `dup-q`).

## Decisions the mockup must reflect (Louis's answers, 9 Dec 2026)

- One **Hetzner Storage Box** (BX21, 5 TB, €10.90/month excl. VAT). Daily automatic snapshots on the box, kept 7 days
  (free, use box space). No second copy.
- Upload through the **browser only** (no import tool).
- **Free password**, must be very strong: at least 16 characters AND rated "Very strong" by zxcvbn-ts
  (≈ 10^20 guesses). Meter: Too weak / Weak / Fair / Strong / Very strong; only Very strong unlocks the button.
  Tip: "Four or five unusual words with spaces are easy to type and very hard to guess."
  Nobody can reset it: forgotten password = files lost (checkbox to confirm at sign-up).
  Typed once per device (keys stay on the device). Changing it is instant (no re-upload).
- **No big previews.** Only small thumbnails (320 px long side, about 12 KB, on the VPS) for grids and icons.
  Gallery, video and everything else open the **real file**, decrypted from the Storage Box piece by piece.
  While a photo loads, its thumbnail is shown blurred, then the original appears.
- **Make photos and videos smaller (optional)**, in the browser, before locking. A before/after comparison lets the
  member judge. Photos: re-encoded to JPEG with the browser's own encoder, resized. Videos: Mediabunny (WebCodecs).
  Levels, photos: Original · High (recommended, long side 3840 px, quality 85) · Medium (2560 px, q 80) · Small
  (1920 px, q 75). Videos: Original · 1080p (recommended) · 720p. Smaller photos keep their date taken (Vault stores
  it); location and camera details are removed. If the smaller file is not at least 20 % smaller, the original is
  kept ("No real gain, keeping the original"). iPhone HEIC photos become JPEG when made smaller.
  Video before/after = a 5-second sample from the middle, played side by side; size estimated from the sample.
  Originals never leave the device when made smaller. A duplicate check also matches the original: adding the
  original again later is refused ("Already in Summer 2026, made smaller").
  Default in Settings: "Ask each time" (other choices: "Always keep originals", "Always make smaller (High)").
- Post-quantum HTTPS: later (after v1, by upgrading OpenSSL on the server). Not shown in the UI.
- Already decided: 12 h bin; 20 GB per file; per-member duplicates by content; invite-only; first account is the
  admin; quotas only go up, min 100 MB; admin has no quota; hard service cap (4.5 TB on a 5 TB box); admin pauses or
  resumes accounts (paused = can open, download, rename, move, delete, but not add); sharing by link was added on
  11 Dec 2026 (a file or a folder, optional end date and password, "Shared links" to stop them; see PROTOCOL 4.6); no
  account deletion; no ending sessions; no alerts; nested folders; drag and drop (folders too); Home Screen app.

## Navigation

Desktop sidebar (280 px): Vault logo · My files · Photos · Music · Recently deleted (count) · Admin (admin only) ·
Settings · bottom: "Your space" meter + member name.
Phone: bottom tab bar (64 px + safe area): Files · Photos · Music · More. "More" holds Recently deleted, Settings,
Admin, Install, Sign out. An "Add" button (mint, 56 px round, plus icon) floats bottom right above the tab bar on Files.
Music mini player sits above the tab bar (phone) / bottom bar (desktop) while something plays.

## Tokens (dark only, Commu's palette)

> **Replaced by `docs/mockup/obsidian/`** (`DESIGN.md` and `tokens.json`: Obsidian, dark and light, one gold accent). The table below is kept as history only.

| Token | Hex | Use |
|---|---|---|
| bg | #0B110E | page |
| surface | #121A16 | sidebar, cards, panels |
| raise | #1A241F | popovers, dialogs, upload panel, tiles for non-photo files |
| border | #1F2A25 | card borders, dividers |
| border-strong | #3E4F46 | inputs, dialog borders |
| track | #22302A | meter/progress tracks |
| text | #E9F0EB | main text |
| text-2 | #B4C3BA | secondary text, nav items |
| muted | #9AAAA1 | captions, meta (min 13 px) |
| faint | #5A7064 | separators/chevrons only, never text that must be read |
| mint | #7FE0B2 | accent, primary button, links, progress |
| mint-hover | #A6F0CB | hover |
| mint-deep | #16382A | selected row/nav background |
| mint-line | #1F5A43 | border of selected things, avatar fill |
| ink | #06140D | text on mint |
| amber | #F0B866 | warnings, duplicates, near full |
| amber-deep | #33280F | warning banner fill (border #5A4618) |
| danger | #FF8A80 | errors, delete |
| danger-deep | #2E1614 | error banner fill (border #5A2A26) |
| info | #8EC5FF | neutral info (rare) |

Font: `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`; mono: `ui-monospace, 'SF Mono', Menlo, Consolas, monospace`.
Type scale (large, for family): display 40/700, h1 30/700, h2 24/700, h3 19/700, body-lg 18, body 16 (line-height
1.5), small 14, caption 13 (smallest allowed). Numbers in columns: `font-variant-numeric: tabular-nums`.
Spacing: 4 · 8 · 12 · 16 · 20 · 24 · 32 · 48. Radius: 8 chips · 10 small · 14 controls/cards · 16 panels ·
20 dialogs/sheets · 999 pills. Control height 48 (min touch 44). Focus ring: 2px solid #7FE0B2, offset 2px.
Shadow (only floating things): `0 16px 40px rgba(0,0,0,.55)`.

## File kinds (tile colours)

> **Replaced by `docs/mockup/obsidian/`** (`DESIGN.md`, "Icons": each kind is told by its icon, not a colour). The colours below are history; the extensions and viewers still hold.

Non-photo files show a type tile: background = kind tint, centred mono extension label in kind colour.

| Kind | Colour | Tint bg | Extensions | Viewer |
|---|---|---|---|---|
| Photo | #8EC5FF | #15212D | jpg jpeg png gif webp avif heic heif bmp svg ico | Gallery (yet-another-react-lightbox); HEIC via heic-to; SVG shown as a picture only (no scripts) |
| Video | #C9A2FF | #201A2D | mp4 m4v mov webm mkv ogv 3gp | Video.js; plays if this browser has the codec, else a clear message |
| Music | #F7A6C8 | #2D1A24 | mp3 m4a aac flac wav ogg oga opus weba aiff | Video.js audio + tags/cover (music-metadata) |
| PDF | #F4A58B | #2D1D17 | pdf | PDF.js |
| Text | #C8D3CC | #1C2420 | txt log md markdown | CodeMirror plain; markdown-it + DOMPurify for md |
| Data | #E8D98B | #2A2717 | json jsonl ndjson csv tsv yaml yml toml xml ini env conf | CodeMirror (JSON folding) / Papa Parse table for csv tsv |
| Code | #8FE3E0 | #15292A | js mjs cjs ts tsx jsx py go rs java kt swift c h cpp hpp cs php rb sh bash zsh ps1 sql html css scss vue svelte lua dart r pl hs ex exs scala clj graphql proto diff patch tex dockerfile makefile gradle | CodeMirror read-only, syntax by extension |
| Archive | #D9B48A | #2A2116 | zip | zip.js listing, open entries inside |
| Other | #9AAAA1 | #1A241F | docx xlsx pptx odt ods odp pages numbers key 7z rar tar gz tgz bz2 xz dmg iso exe apk epub psd ai sketch fig tif tiff rtf and anything else | Download only ("Vault can't show this kind of file yet") |

Preview limits: text/code/data/markdown up to 50 MB shown (above: "Too large to show here, download it");
CSV table up to 100 000 rows; photos up to 50 MB shown, any size downloadable; HEIC converted for display only in
browsers that can't show it (Chrome, Firefox); ZIP: any size, listing by random access; entries up to 50 MB open in the
matching viewer; ZIP entries with their own password: download only. Video/music/PDF: any size (streamed).

## Words (plain, family-friendly)

Use: "Add files", "New folder", "Move to…", "Rename", "Download", "Delete" (goes to Recently deleted), "Restore",
"Delete now", "Recently deleted", "Gone in 9 h", "Your space", "Locking and sending" (upload), "Checking"
(fingerprint before upload), "Making smaller", "Already in <folder>", "Paused: no connection", "Pause account",
"Resume account", "Invite", "Raise space", "Password" (never "passphrase"), "Sign in", "Sign out of this device".
Never: encrypt/decrypt jargon in member-facing UI (fine in the overview/design-system docs), "quota" (say "space"),
"error" alone. Errors say what happened and what to do.

## Sample data (use consistently)

Members: **Louis** (admin, no limit, 2.31 TB, 61 204 files), **Marie** (500 GB, 312 GB used, 18 950 files),
**Paul** (200 GB, 188 GB used = 94 %, near full, 9 812 files), **Léa** (100 GB, 4.2 GB, 640 files, joined 2 Dec),
**Jo** (100 GB, 12 GB, paused since 1 Dec, 1 020 files). Total 2.83 TB, 91 626 files.
Storage Box BX21 (Falkenstein): 5 TB, €10.90/month; files 2.83 TB + snapshots 96 GB = 2.92 TB used (58 %).
Service cap 4.5 TB. VPS: thumbnails 1.1 GB, database 180 MB, last database copy 03:00 today; 268 GB free.
Cost per member = share of stored bytes × €10.90: Louis €8.90, Marie €1.20, Paul €0.72, Jo €0.05, Léa €0.02.
Invites: "For Hugo" 100 GB, waiting, expires in 6 days · Léa's (used 2 Dec) · "For Anne" expired 28 Nov.
File types by size: Videos 1.62 TB (57 %), Photos 0.98 TB (35 %), Archives 140 GB (5 %), Music 52 GB (2 %),
PDF 18 GB, Code and text 6 GB, Other 14 GB. Top extensions: .mov 1.12 TB · .mp4 0.48 TB · .heic 0.61 TB · .jpg 0.34 TB
· .zip 140 GB · .flac 41 GB · .pdf 18 GB · .png 22 GB · .mp3 11 GB · .docx 3 GB.
Member Marie's view (default signed-in user for member screens): space 312 GB of 500 GB (62 %).
Folders: My files › Family › Summer 2026 (Beach day 86 files, Grandma 80th 142, Videos 9, Scans 31);
also top level: Family, Music, Documents, Work, Phone backup. Music › Piano (12 tracks: Clair de lune.flac 5:20,
Gymnopédie No.1.flac 3:05, Nocturne Op.9 No.2.flac 4:30 …). Files in Summer 2026: IMG_4821.jpg 4.2 MB, IMG_4822.heic
2.9 MB, Sunset dance.mp4 1.8 GB 4:12, IMG_4840.jpg 3.7 MB, Itinerary.pdf 310 KB, Packing list.md 2 KB, Budget.csv
18 KB, photos-export.zip 640 MB, route.json 44 KB, Campfire song.m4a 6.1 MB 3:05, Boat trip.mov 2.1 GB.
Photo placeholders: use tinted blocks (#2B3A32, #33402F, #2E3640, #3A3330, #2F3B3B, #2A3340) with soft
radial-gradient highlights; never real images.

## Canonical pieces (copy these exactly)

> **Replaced by `docs/mockup/obsidian/`** (`components.css`, `layout.css` and the boards in `boards/`). The pieces below, including the phone frame, are history only.

Logo mark: 36×36 radius 11 mint square, ink padlock icon:
`<span style="width: 36px; height: 36px; border-radius: 11px; background: #7FE0B2; color: #06140D; display: inline-flex; align-items: center; justify-content: center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path></svg></span>`

Primary button: `min-height: 48px; padding: 0 20px; border-radius: 14px; border: 0; background: #7FE0B2; color: #06140D; font: 700 16px system-ui; display: inline-flex; align-items: center; gap: 8px`
Secondary: same with `border: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.05); color: #E9F0EB; font-weight 600`.
Danger: `border: 1px solid #5A2A26; background: transparent; color: #FF8A80`.
Disabled: primary at `background: #22302A; color: #9AAAA1` + `disabled` attribute.
Input: `min-height: 48px; padding: 0 16px; border-radius: 14px; background: #121A16; border: 1px solid #3E4F46; color: #E9F0EB; font: inherit` with a visible `<label>` above (15px, 600).
Meter: track 8px #22302A radius 8, fill mint (amber ≥ 90 %, danger at 100 %).
Dialog: `background: #1A241F; border: 1px solid #3E4F46; border-radius: 20px; padding: 24px; box-shadow: 0 16px 40px rgba(0,0,0,.55)`, title h2 22px, actions right-aligned (phone: full-width stacked).
Banner warn: `background: #33280F; border: 1px solid #5A4618; color: #F7D9A6; border-radius: 14px; padding: 12px 16px`.
Banner error: `background: #2E1614; border: 1px solid #5A2A26; color: #FFC2BC`.
Toast: raise bg, border-strong, radius 14, icon + one line + optional action link.

Desktop shell and phone tab bar: copy from `SHELL.html` (same folder as this spec). Move the active nav highlight
(background #16382A, color #E9F0EB, weight 600, icon stroke #7FE0B2) to the screen's own item.

Phone frame (replaced by `m-phone` in `docs/mockup/obsidian/layout.css`) (inside a strip artboard): a 390×844 box, `border-radius: 44px; border: 1px solid #3E4F46; background: #0B110E; overflow: hidden; position: relative; box-shadow: 0 24px 60px rgba(0,0,0,.5)`; top inset 48px of empty bg (no fake status bar), content, bottom tab bar 72px (`background: #121A16; border-top: 1px solid #1F2A25`) with 4 items (icon 24 + 13px label), active item mint. Above each phone: a caption block (h2 20px title + 14px muted one-line description), width 390.
Strip artboard: root `width: W px; height: H px; box-sizing: border-box; padding: 48px; background: #0B110E; display: flex; gap: 48px; align-items: flex-start`, W = n×390 + (n−1)×48 + 96, H = 844 + 96 + caption ≈ 1040. Title of the strip as h1 30px at top-left is optional; captions per phone required.

States board artboard (desktop): root `width: 1440px; box-sizing: border-box; padding: 48px; background: #0B110E; color: #E9F0EB; font-family: …` with an h1 (30px) + one muted line saying what the board shows, then a CSS grid of labelled panels; each panel has a caption (14px muted, uppercase not needed) naming the situation ("When the file is already there"). Fixed height to content; `$preview` = its w×h; set canvas `h` to match.

## Canon, round 2 (fixes after review: every artboard must match these)

- Phone tab bar is 80 px (incl. safe area). Focus ring offset 3 px.
- **Summer 2026** (Family): "4 folders · 23 files · 4.8 GB". Gallery inside it counts 14 photos and videos:
  IMG_4821.jpg is "4 of 14", IMG_4840.jpg is "6 of 14". (Beach day has 86 files; don't use 86 for Summer 2026.)
- **Boat trip.mov**: 2.1 GB, 5:48, 4K, everywhere. **IMG_4840.jpg** was made smaller: 1.4 MB (was 3.7 MB), badge "Made smaller".
- **main.go**: 6 KB · 214 lines. **photos-export.zip**: 1 204 items · 640 MB.
- **Music folders (playlists)**: Piano 12 tracks · 49 min · Road trip 2026 31 tracks · Campfire 6 · Voice notes 14. Use
  the desktop D-Music track lengths. Repeat label: "Repeat playlist".
- **Make smaller, 24 photos** totals: Original 96 MB · High 41 MB · Medium 27 MB · Small 17 MB.
- **Recently deleted** items: IMG_4830.jpg (Gone in 9 h 12 min), Old scans folder, 31 files (Gone in 4 h), Draft notes.md
  (Gone in 18 min, amber). Each has Restore and Delete now (phone: Restore + ⋯ menu with Delete now).
  "Delete now" and "Empty now" ask first: "Delete for good? This can't be undone." Delete for good / Cancel.
- **Delete dialog**: title "Delete 2 items?", text "They stay in Recently deleted for 12 hours, then they are gone for good."
- **Paused account** text (member side), everywhere: "Louis paused your account. You can still open, download, rename,
  move and delete your files, but you can't add new ones." New folder stays allowed.
- **Vault full** (member side), everywhere: "Vault is full, so nobody can add files right now. Ask Louis to make room."
- **Space full** (member side): "Your space is full (500 GB of 500 GB). Delete files or ask Louis for more."
- **Not enough space** examples are shown **for Paul** (200 GB, 188 GB used, 12 GB left): "These files need 14.1 GB and
  you have 12 GB left. Ask Louis for more, or add fewer files." Caption the panel "Paul, almost full".
- **File over 20 GB**: "Holiday raw.mov is 24.3 GB: the limit is 20 GB." Actions: "Make it smaller" (videos) · "Skip".
- **Re-adding something that is in Recently deleted**: row "In Recently deleted · Restore it instead" (amber) with a Restore link.
- **Resuming**: adding the same file again shows "Continuing · 48 % already sent".
- **Same name** (adding, moving or renaming): "There is already a Budget.csv here." Keep both (Budget (2).csv) / Cancel.
- **Session**: "You haven't used Vault on this device for 30 days, so it signed you out. Your files are safe." (no other
  periodic re-entry of the password).
- **Hugo's invite**: created 9 Dec, "Waiting · expires 16 Dec", link `files.arysociety.com/join#k3P9-wQ7d-Lm2x-8hTe`
  shown in full (wrap it with `word-break: break all` or a smaller font; never clip it). Waiting invites have "Copy link"
  and "Cancel invite".
- **Password samples**: Too weak "summer2026"; Fair "otter lantern" (13 characters); Very strong
  "otter lantern pickle orbit fjord" (Marie's sign-up only; other screens show dots).
- **Wording**: no codec names on member screens (say "this kind of video, recorded in the iPhone's space-saving format");
  details panels say "Video (MP4)", "Music (M4A)". "Sign out of this device: you'll need your password to come back."
  (never "keys"). Damaged file: "This file failed its check: part of it was changed or damaged. Download it to try
  anyway, or ask Louis." Admin, Vault full: "…then raise the Vault limit in the server's settings file."
- **PDF with its own password**: PDF.js asks for it in the page ("This PDF has its own password" + field + Open).
  **ZIP entry with its own password**: download only.
- **Photo over 50 MB**: "This photo is too large to show here (82 MB). Download it to open it."
- **Browser can't run Vault** (private window without storage, or outdated browser): "This browser can't keep Vault
  safely on this device. Open Vault in a normal window of an up-to-date browser."
- **server.log** sample content: ordinary web-server lines from Marie's own work project (GET /api/orders 200 …), never
  Vault admin events.

## Canon, round 3: disk cache, large files, download history (Louis, 9 Dec 2026)

**Disk cache on the VPS** (new, admin-controlled)
- Holds the *locked* pieces (4 MB) already fetched from the Storage Box, so reading them again (seeking in a video,
  reopening a PDF, a CSV, a ZIP listing) does not go back to the box. Pieces are ciphertext: a copy of the cache disk
  reveals nothing, so no extra protection is needed. Not backed up (it can always be rebuilt).
- Filled only by **opening** things in the page (the piece-by-piece reads). **Never filled by downloads**: a download
  reads from the cache if the pieces are there, but adds nothing and refreshes nothing, so a 20 GB download can't push
  everyone else's pieces out.
- Least-recently-used pieces leave first when it is full. A file deleted for good is purged from it at once. Files over
  1 GB are streamed straight through, never cached (admin can change this threshold).
- Admin setting "Cache size": default 100 GB (admin's example), can go up or down, min 1 GB, max 80 % of the VPS's free
  disk (268 GB free now → max 214 GB). Admin card shows: size setting, used (64.2 GB of 100 GB = 64 %), hit rate last
  7 days (87 %), pieces held (16 050), largest threshold (files over 1 GB are not cached), VPS free disk (268 GB), buttons
  "Change size" and "Clear cache". "Clear cache" asks first: "Nothing is lost. Pieces are fetched from the Storage Box
  again when needed, so opening files is slower for a while." Changing the size down evicts oldest pieces first.
- Thumbnails (320 px) are not part of the cache: they stay on the VPS permanently.
- Members never see the cache (only that opening is fast).

**Too large to browse** (rule, shown in the viewer and in the limits tables)
- Text, code, markdown, JSON, CSV/TSV and photos are shown in the page only up to **50 MB**. Above that the viewer shows
  "too large" with Download (no partial peek). Example: "Orders 2019-2026.csv · 1.2 GB: This file is too large to scroll
  through here. Download it to open it in a spreadsheet app." Video, music, PDF and ZIP listings have no size limit
  (read piece by piece).
- Too-large files are never read for viewing, so they never enter the cache.
- Downloads are never cached and say so: "Downloads go straight through. Vault keeps no copy on its server."

**Download history** (audit, last 10 per file)
- For each file the server keeps its last 10 downloads: when (date, time), who (the member), device (e.g. "Chrome on
  Windows", "Safari on iPhone"), IP address (82.64.xx.xx shown in full to the owner), how much left the server
  ("Complete" or "Partial, 38 %"), and how ("Single file" or "In the folder Summer 2026.zip"). Older entries drop off.
  Removed when the file is deleted for good.
- Visible only to the file's owner, in the file's **Details** (computer: right panel or dialog; phone: sheet).
  Admin sees nothing per file (names are locked). No alerts. The row from the current device says "This device".
- What counts as a download: the server decides by what it sent. A session that receives all or most pieces of a file
  within a day, or that the app marks as a download, is recorded, whatever the client claims. Opening in the page
  (a preview, a gallery photo) is not a download unless the whole file was read.
- A folder download adds one entry to every file in it.
- Admin members table does not show downloads.
