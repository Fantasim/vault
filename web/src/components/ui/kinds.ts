/** File kinds, as sent to the server (docs/PROTOCOL.md 4.5) and drawn in docs/mockup/DS-FileTypes. */
export const KINDS = ['photo', 'video', 'music', 'pdf', 'text', 'data', 'code', 'archive', 'other'] as const
export type Kind = (typeof KINDS)[number]

export const KIND_LABEL: Record<Kind, string> = {
  photo: 'Photos',
  video: 'Videos',
  music: 'Music',
  pdf: 'PDF',
  text: 'Text',
  data: 'Data',
  code: 'Code',
  archive: 'Archives',
  other: 'Other',
}

/** Tailwind classes per kind: tinted background and kind-coloured text. */
export const KIND_CLASS: Record<Kind, { tile: string; text: string }> = {
  photo: { tile: 'bg-photo-tint', text: 'text-photo' },
  video: { tile: 'bg-video-tint', text: 'text-video' },
  music: { tile: 'bg-music-tint', text: 'text-music' },
  pdf: { tile: 'bg-pdf-tint', text: 'text-pdf' },
  text: { tile: 'bg-text-kind-tint', text: 'text-text-kind' },
  data: { tile: 'bg-data-tint', text: 'text-data' },
  code: { tile: 'bg-code-tint', text: 'text-code' },
  archive: { tile: 'bg-archive-tint', text: 'text-archive' },
  other: { tile: 'bg-other-tint', text: 'text-other' },
}

const EXT: Record<Exclude<Kind, 'other' | 'pdf'>, string> = {
  photo: 'jpg jpeg png gif webp avif heic heif bmp svg ico',
  video: 'mp4 m4v mov webm mkv ogv 3gp',
  music: 'mp3 m4a aac flac wav ogg oga opus weba aiff',
  text: 'txt log md markdown',
  data: 'json jsonl ndjson csv tsv yaml yml toml xml ini env conf',
  code: 'js mjs cjs ts tsx jsx py go rs java kt swift c h cpp hpp cs php rb sh bash zsh ps1 sql html css scss vue svelte lua dart r pl hs ex exs scala clj graphql proto diff patch tex dockerfile makefile gradle',
  archive: 'zip',
}

const BY_EXT = new Map<string, Kind>()
for (const [kind, list] of Object.entries(EXT)) for (const e of list.split(' ')) BY_EXT.set(e, kind as Kind)
BY_EXT.set('pdf', 'pdf')

/** Kind for an extension (any case, with or without the dot). Unknown extensions are "other". */
export function kindForExt(ext: string): Kind {
  return BY_EXT.get(ext.replace(/^\./, '').toLowerCase()) ?? 'other'
}

/** Lower-case extension of a file name ("" when there is none). Dotfiles like ".env" count as the extension. */
export function extOf(name: string): string {
  const i = name.lastIndexOf('.')
  const e = i >= 0 ? name.slice(i + 1).toLowerCase() : ''
  return /^[a-z0-9]{1,10}$/.test(e) ? e : ''
}
