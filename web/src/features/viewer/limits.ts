import type { LibFile } from '@/features/library/types'

/** Text, code, data, markdown and photos are shown in the page up to this size; above it, download only. */
export const SHOW_LIMIT = 50_000_000

/** CSV and TSV tables stop here (the 50 MB rule usually bites first). */
export const CSV_ROW_LIMIT = 100_000

export type ViewerType = 'gallery' | 'audio' | 'pdf' | 'markdown' | 'csv' | 'json' | 'code' | 'text' | 'zip' | 'unsupported'

type Keyed = Pick<LibFile, 'kind' | 'ext'>

/** Which viewer opens a file, by kind and extension (docs/mockup/SPEC.md "File kinds"). */
export function viewerType(file: Keyed): ViewerType {
  switch (file.kind) {
    case 'photo':
    case 'video':
      return 'gallery'
    case 'music':
      return 'audio'
    case 'pdf':
      return 'pdf'
    case 'archive':
      return file.ext === 'zip' ? 'zip' : 'unsupported'
    case 'text':
      return file.ext === 'md' || file.ext === 'markdown' ? 'markdown' : 'text'
    case 'data':
      if (file.ext === 'csv' || file.ext === 'tsv') return 'csv'
      if (file.ext === 'json' || file.ext === 'jsonl' || file.ext === 'ndjson') return 'json'
      return 'code'
    case 'code':
      return 'code'
    default:
      return 'unsupported'
  }
}

/** Kinds of viewer that read the whole file into the page, and so have a size limit. */
const LIMITED: ReadonlySet<ViewerType> = new Set(['markdown', 'csv', 'json', 'code', 'text'])

/** True when the file must be downloaded instead of shown (the "too large to scroll through" screen). */
export function tooLargeToShow(file: Pick<LibFile, 'kind' | 'ext' | 'size'>): boolean {
  const t = viewerType(file)
  if (t === 'gallery') return file.kind === 'photo' && file.size > SHOW_LIMIT
  return LIMITED.has(t) && file.size > SHOW_LIMIT
}

export function isGallery(file: Keyed): boolean {
  return viewerType(file) === 'gallery'
}

/** Extension to CodeMirror language id; unknown ones fall back to plain text. */
export const LANGUAGE_BY_EXT: Readonly<Record<string, string>> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx',
  json: 'json', jsonl: 'json', ndjson: 'json',
  py: 'python', go: 'go', rs: 'rust', java: 'java', kt: 'java', c: 'cpp', h: 'cpp', cpp: 'cpp', hpp: 'cpp',
  cs: 'csharp', php: 'php', rb: 'ruby', sh: 'shell', bash: 'shell', zsh: 'shell', ps1: 'powershell',
  sql: 'sql', html: 'html', css: 'css', scss: 'css', vue: 'html', svelte: 'html', xml: 'xml', yaml: 'yaml', yml: 'yaml',
  toml: 'toml', ini: 'properties', env: 'properties', conf: 'properties', md: 'markdown', markdown: 'markdown',
  swift: 'swift', lua: 'lua', dart: 'dart', r: 'r', pl: 'perl', hs: 'haskell', ex: 'elixir', exs: 'elixir',
  scala: 'scala', clj: 'clojure', graphql: 'graphql', proto: 'protobuf', diff: 'diff', patch: 'diff', tex: 'stex',
  dockerfile: 'dockerfile', makefile: 'shell', gradle: 'groovy',
}

/** "Go", "Python"... for the label in the code viewer's bar. */
export const LANGUAGE_LABEL: Readonly<Record<string, string>> = {
  javascript: 'JavaScript', jsx: 'JavaScript (JSX)', typescript: 'TypeScript', tsx: 'TypeScript (TSX)', json: 'JSON',
  python: 'Python', go: 'Go', rust: 'Rust', java: 'Java', cpp: 'C / C++', csharp: 'C#', php: 'PHP', ruby: 'Ruby',
  shell: 'Shell', powershell: 'PowerShell', sql: 'SQL', html: 'HTML', css: 'CSS', xml: 'XML', yaml: 'YAML', toml: 'TOML',
  properties: 'Settings', markdown: 'Markdown', swift: 'Swift', lua: 'Lua', dart: 'Dart', r: 'R', perl: 'Perl',
  haskell: 'Haskell', elixir: 'Elixir', scala: 'Scala', clojure: 'Clojure', graphql: 'GraphQL', protobuf: 'Protobuf',
  diff: 'Diff', stex: 'LaTeX', dockerfile: 'Dockerfile', groovy: 'Gradle', plain: 'Plain text',
}

export function languageFor(ext: string, name: string): string {
  const lower = name.toLowerCase()
  if (lower === 'dockerfile' || lower.endsWith('.dockerfile')) return 'dockerfile'
  if (lower === 'makefile') return 'shell'
  return LANGUAGE_BY_EXT[ext] ?? 'plain'
}
