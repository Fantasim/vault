# Vault Obsidian

The design system of Vault, the private end-to-end encrypted file vault for Louis's family and friends
(files.arysociety.com). It replaces the dark mint look inherited from Commu.

Obsidian in one line: **quiet glass, one gold key.** Monochrome frosted panels on a near-black or pale ground, a
single champagne accent that always means "sealed and yours", and shapes instead of sentences.

## What it has to feel like

- **Strong and trustworthy.** Calm, heavy, precise. Nothing bounces, nothing shouts. Security is shown as a shape
  (the lock, the Sealed mark, the three-node diagram), never as jargon.
- **Minimal.** Every element is simple and goes straight to the point. If a fact is not needed to choose the next
  action, it is not in the main view: it goes in a tooltip or in Details.
- **Visual first.** People read shapes faster than text. Use a clear icon, a ring, a bar or a diagram before a
  sentence. A screen should be understandable with the words covered.
- **Readable.** Some members are elderly. Body text is 16px. Nothing is smaller than 13px (`caption`), and that
  size is only for the word under a phone tab icon.

## Themes

Two themes, following the device: `dark` (the first and reference theme) and `light`. Every colour token has a value
in both. Set `data-theme="dark"` or `data-theme="light"` on `<html>`.

The photo and video viewer is **dark in both themes**: wrap it in `.v-viewer`, which pins the dark values.

## Colour

The interface is black, white and one gold. There is no second accent and no decorative colour. The one exception is data: charts use a small set of lively data colours, and only charts do.

| Role | Token | Rule |
|---|---|---|
| Ground | `bg`, `glow-cool`, `glow-warm` | The page is `bg` with two very soft lights (class `.v-ground`). Glass needs them to look like glass. |
| Resting glass | `glass`, `hairline`, `shadow-glass` | Panels, tiles, the rail, inputs (class `.v-glass`). |
| Floating glass | `glass-float`, `hairline-strong`, `shadow-float` | Anything that sits over content: docks, tooltips, menus, dialogs, sheets, toasts (class `.v-float`). |
| Text | `text`, `text-muted` | `text-muted` only for secondary words and resting nav icons, never below 13px. |
| Main action | `primary`, `on-primary` | White on dark, ink on light. **One per view.** |
| Gold | `gold`, `gold-fill-a/b`, `gold-wash`, `gold-line` | Only for: the Vault lock mark, Sealed, folder icons, the highlighted chart series, selection, the focus ring. Never for a button fill, a heading or decoration. |
| Charts | `chart-1` violet, `chart-2` warm gold, `chart-4` teal, `chart-5` pink, `chart-3` grey, `track` | Data colours, for charts and their legends only: never on a button, text or icon elsewhere. `chart-3` is always "everything else". Each part is also named by an icon. A single-series chart uses `chart-2`. |
| States | `danger`, `warn`, `ok` (+ `-wash`, `-line`) | Only to report a state. `ok` only when something finished. |

Contrast: `text` and `text-muted` pass 4.5:1 on `bg` and on both glasses in both themes; `gold`, `danger`, `warn`
pass 4.5:1 as text; `control-border` passes 3:1.

## Glass

Glass is the one material. A glass surface is always the same four things together: a translucent fill, a 1px
hairline, a lit top edge with a deep soft shadow, and a 30px backdrop blur (`blur-glass`).

- Two levels only: **resting** (`.v-glass`) and **floating** (`.v-float`). Do not invent a third.
- Never stack glass on glass more than once (a glass button inside a glass panel is the limit).
- No coloured gradients, no glow other than `shadow-primary` and `shadow-gold`, no borders thicker than 1px except
  the 2px focus ring and selection ring.

## Type

Inter Tight for titles and numbers (`--font-display`), Inter for everything else (`--font-text`). Both are hosted
Google fonts. Weights 400, 500 and 600 only: titles are 500, never bold.

| Style | Size | Use |
|---|---|---|
| `display` | 46px | The screen title on a computer. One per screen. |
| `title` | 30px | The screen title on a phone, a file name in Details, a dialog title. |
| `heading` | 22px | The one sentence inside a panel. |
| `numeral` | 40px | The big number in a chart. |
| `body-lg` | 18px | Explanations (How it works, dialogs). |
| `body` | 16px | Default. |
| `label` | 16px / 500 | Buttons, tile names, menu items, fact values. |
| `small` | 14px | Tooltips, chart captions, badges. |
| `caption` | 13px | The floor. Words under phone tab icons. |

## Shape and space

- Radii are large and grow with the surface: 12 tooltip, 14 chip, 16 rail item, 18 control, 22 tile, 26 panel and
  docks, 30 dialog and sheet. Never a sharp corner.
- Controls are 52px high on a computer, the main action in a panel 56px, phone icon buttons 48px. Nothing a finger
  must hit is under 48px.
- Spacing steps: 4, 8, 12, 16, 20, 24, 32, 48. Tiles and panels sit 16px apart on a computer, 12px on a phone.
  Page margin 32px on a computer, 16px on a phone.

## Icons

Lucide icons (`lucide-react` in the app), 24px box, stroke 1.75, round caps and joins, drawn in `currentColor`.
Larger uses thin the stroke: 34px folder icon at 1.5, 44px kind icon in a file tile at 1.25.

- An icon-only control always has an `aria-label`, and on a computer a tooltip (`.v-tip.v-float`) with the same words.
- A phone has no tooltips, so phone bars put a 13px word under each icon (`.v-tab`, `.v-act`).
- One meaning per icon across the app: `folder` folder, `image` photo, `film` video, `music` music, `file-text`
  document, `table` spreadsheet or data, `archive` archive, `shield-check` Sealed, `lock` the Vault mark and the key.
- Each kind of file is told by its **icon**, not by a colour. The old per-kind tile colours are gone.

## Charts and long content

- **Continuous shapes.** A share bar is one pill with its parts touching, never separate blocks. Rings have round caps and a soft glow of their own colour.
- **One figure per chart.** A ring shows only its percentage. The exact amount ("64.2 of 100 GB") appears in a tooltip on hover or focus. If a shape already tells a number, do not also write a sentence about it. On a phone, keep the one figure and leave the rest to Details.
- **Panels are as tall as their content.** A card never grows to match its neighbour and never carries an empty band. Equal size is only for things that are really comparable (the tiles of a file grid, the dialogs of one flow, which share one size with their buttons in the same place). Cards side by side keep their tops aligned and their bottoms free (two columns, not a stretched grid); small data gives small cards.
- **Only scrolling lists and media fill the space.** A list (recent downloads, members, the downloads of one file) takes the height that is left and scrolls; a viewer takes the screen. A long list inside a card gets a maximum height (about 26rem) and scrolls rather than pushing the page.
- **No hard cuts.** Content longer than its container scrolls inside it and fades out at the edges, under whatever is pinned above or below. The scrollbar is a slim pill. A long name clips on one line with an ellipsis.
- **Clipped text keeps its letters.** A one-line clip (`overflow: hidden`) cuts the tails of g j p q y and the accents of capitals unless the line box is taller than the font: every clipped class (`.v-clip`, titles, names, hints) carries `padding-block: .16em; margin-block: -.16em`. Fix it in the class, never by a one-off `leading-*` on a screen.
- **Every bar explains itself.** Each bar of a chart is focusable and opens a tooltip on hover and on focus (the month and the count, then the entries with date and time, device, "This device", complete or partial); the same text is its accessible name. The rows are listed under the chart, in a scrolling list; a gold dot marks a download from a device that is not this one.
- **One reminder per screen.** The trust reassurance is the Sealed badge in the header (and "Sealed, only you" on a file's own facts). A screen that shows Sealed does not also carry a trust panel or a repeated sentence; the diagram lives on "How it works" and on sign-in.

## Showing trust

Three shapes carry it, always in gold:

1. **The mark**: a gold tile with a lock (`.v-mark`). Top of the rail, sign-in screens.
2. **Sealed**: a shield with a tick and the word "Sealed" (`.v-sealed`), always visible in the header; it opens
   "How it works". Per file, the line "Sealed. Only you can open it."
3. **The diagram**: device, lock, server joined by dashes (`.v-trust`), with the sentence "Locked on your device.
   Only you hold the key."

The "How it works" page explains with the same diagram, one step per screenful, body text in `body-lg`.

## Sharing by link

A member shares one file or one folder with a link (PROTOCOL 4.6). The Share dialog (one fixed size) asks how long it
works (a Segmented: 1 day, 7 days, 30 days, Never) and, behind a switch, a password, then shows the whole link in a
read-only field with Copy link as the one primary button and one warn banner ("Anyone with this link can open it. You
can stop it at any time."). A shared item wears a small round **neutral** link mark on its tile or row (never gold:
gold means sealed and yours), Details says "Shared by link · until 18 Dec" with Copy link and Stop sharing, and the
protection fact becomes "Sealed, you and people with the link". "Shared links" (from Settings, or More on a phone)
lists the links as rows: what, a small neutral time-left ring with its words, how often opened, Copy link and Stop;
ended ones below, dimmed. The visitor's page has no rail and no dock: the gold mark, the title, Sealed, the files,
one Save, and one quiet footer line.

## Screen anatomy

**Computer.** A 72px icon-only glass rail on the left (mark, My files, Photos, Music, Recently deleted, then
Settings and the avatar at the bottom). Header row: back button, `display` title, then search, Sealed and the one
primary button on the right. Content: folders as a row of tiles, files as a grid of square tiles; a 336px right
column for the space ring and the newest downloads.

**Phone.** Header: back, `title`, search and Sealed as icon buttons. A compact space strip. Folders in a row that
scrolls sideways; files in a three-column grid. One floating dock at the bottom: Files, Photos, the Add button in
the middle, Music, More.

**Viewer.** The picture as large as possible on a blurred, darkened copy of itself. One floating bar at the bottom
(filmstrip, then icon actions). Details in a floating panel on the right (computer) or a sheet from the bottom
(phone): file name, then facts as an icon plus a value, the downloads bar chart, and the single Download button.

**Main view diet.** Photo tiles carry no text. File tiles carry an icon and a name. Folder tiles carry an icon, a
name and a count. Dates, sizes and everything else live in tooltips, list mode or Details.

## Words

Plain words, sentence case, no jargon. Use: Add files, New folder, Move to…, Rename, Download, Delete, Restore,
Delete now, Recently deleted, Your space, Sealed, Password, Sign in, Search, How it works, Details.
Never: encrypt, decrypt, quota, upload, passphrase, or "error" on its own. An error says what happened and what to
do next.

## Using it in the Vault app

`tokens.json` is the source of truth. In the app (React 19, Tailwind, shadcn/ui on Base UI) the tokens become CSS
variables on `:root` per theme and Tailwind theme colours; `components/bundle.css` is the reference implementation
of every component (class prefix `v-`), to be matched 1:1 by the React components. The `.v-ph-*` classes are mock
pictures for previews and mockups only.

Motion (not tokenised): 150ms ease-out for hover and press, 220ms for menus, sheets and dialogs; honour
`prefers-reduced-motion`. Where `backdrop-filter` is unsupported, glass falls back to its fill colour, which is
why `glass-float` is nearly opaque.
