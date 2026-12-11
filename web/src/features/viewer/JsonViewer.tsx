import { ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Segmented } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import { BytesGate, ViewerBar } from './BytesGate'
import { CodeView } from './code/CodeView'
import { FULL, fitForText, useReportFit, type Fit } from './fit'
import { decodeText, lineCount } from './text'
import { useBytes, type FileSource } from './useBytes'

export type JsonParse = { ok: true; value: unknown; lines: boolean } | { ok: false; message: string }

/** JSON, or JSON Lines (one value per line, shown as a list). */
export function parseJson(text: string, ext: string): JsonParse {
  if (ext === 'jsonl' || ext === 'ndjson') {
    const out: unknown[] = []
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!.trim()
      if (!l) continue
      try {
        out.push(JSON.parse(l))
      } catch {
        return { ok: false, message: `Line ${i + 1} is not valid JSON.` }
      }
    }
    return { ok: true, value: out, lines: true }
  }
  try {
    return { ok: true, value: JSON.parse(text), lines: false }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'This is not valid JSON.' }
  }
}

const PAGE = 200

function summary(v: unknown): string {
  if (v === null || typeof v !== 'object') return 'One value'
  if (Array.isArray(v)) return `[${v.length} ${v.length === 1 ? 'item' : 'items'}]`
  const n = Object.keys(v as object).length
  return `{${n} ${n === 1 ? 'key' : 'keys'}}`
}

function Leaf({ value }: { value: unknown }) {
  if (typeof value === 'string') return <span className="break-all text-pdf">"{value}"</span>
  if (typeof value === 'number') return <span className="text-data">{String(value)}</span>
  return <span className="text-info">{String(value)}</span>
}

function Node({ name, value, depth }: { name?: string; value: unknown; depth: number }) {
  const branch = value !== null && typeof value === 'object'
  const [open, setOpen] = useState(depth < 1)
  const [shown, setShown] = useState(PAGE)
  const label = name !== undefined ? <span className="text-code">{name}</span> : null
  if (!branch) {
    return (
      <li className="flex gap-2 py-0.5 pl-6">
        {label}
        {label ? <span className="text-muted">:</span> : null}
        <Leaf value={value} />
      </li>
    )
  }
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value as object)
  return (
    <li className="py-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-8 w-full items-center gap-1 rounded-chip text-left hover:bg-white/5"
      >
        <ChevronRight className={`size-5 shrink-0 text-muted transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
        {label}
        {label ? <span className="text-muted">:</span> : null}
        <span className="text-muted">{summary(value)}</span>
      </button>
      {open ? (
        <ul className="ml-3 border-l border-border pl-2">
          {entries.slice(0, shown).map(([k, v]) => (
            <Node key={k} name={k} value={v} depth={depth + 1} />
          ))}
          {entries.length > shown ? (
            <li className="pl-6 py-1">
              <button type="button" className="text-mint hover:underline" onClick={() => setShown((s) => s + PAGE)}>
                Show {Math.min(PAGE, entries.length - shown)} more of {entries.length - shown}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  )
}

export function JsonViewer({ file, source, onDownload }: { file: LibFile; source: FileSource; onDownload: () => void }) {
  const state = useBytes(source)
  return (
    <BytesGate state={state} retry={state.retry} onDownload={onDownload}>
      {(bytes) => <JsonBody file={file} bytes={bytes} />}
    </BytesGate>
  )
}

export function JsonBody({ file, bytes }: { file: Pick<LibFile, 'ext' | 'name'>; bytes: Uint8Array }) {
  const text = useMemo(() => decodeText(bytes), [bytes])
  const parsed = useMemo(() => parseJson(text, file.ext), [text, file.ext])
  const [mode, setMode] = useState<'tree' | 'raw'>('tree')
  const effective = parsed.ok ? mode : 'raw'
  useReportFit(
    useMemo<Fit>(() => {
      if (effective === 'raw' || !parsed.ok) return fitForText(text)
      // The tree is about as big as the value written out with two-space indents (first level open).
      if (text.length > 512_000) return FULL
      return fitForText(JSON.stringify(parsed.value, null, 2) ?? '')
    }, [effective, parsed, text]),
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewerBar>
        <Segmented
          aria-label="How to show this file"
          value={effective}
          onValueChange={setMode}
          options={[
            { value: 'tree', label: 'Tree' },
            { value: 'raw', label: 'Raw' },
          ]}
        />
        {parsed.ok ? (
          <span>{parsed.lines ? 'One value per line' : summary(parsed.value)}</span>
        ) : (
          <span className="text-amber" role="status">
            Can't show it as a tree: {parsed.message}
          </span>
        )}
        <span className="ml-auto tabular-nums">{lineCount(text).toLocaleString('en-GB')} lines</span>
      </ViewerBar>
      <div className="min-h-0 flex-1 overflow-auto">
        {effective === 'tree' && parsed.ok ? (
          <ul className="p-4 font-mono text-[0.9375rem]" data-testid="json-tree">
            <Node value={parsed.value} depth={0} />
          </ul>
        ) : (
          <CodeView text={text} language="json" wrap={false} fold label={file.name} />
        )}
      </div>
    </div>
  )
}
