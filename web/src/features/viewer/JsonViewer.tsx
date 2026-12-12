import { foldAll, unfoldAll } from '@codemirror/language'
import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, ListTree, Search } from 'lucide-react'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LibFile } from '@/features/library/types'
import { BytesGate } from './BytesGate'
import { ICON } from './chrome'
import { CodeView } from './code/CodeView'
import { useReportActions, useReportExtra, type BarAction } from './extras'
import { formatCount, kindLine } from './facts'
import { decodeText, lineCount } from './text'
import { ToolButton, copyAction } from './tools'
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

/** "Fold all" / "Unfold all" for the tree: a new `epoch` makes every branch open or close. */
const TreeControl = createContext<{ epoch: number; open: boolean }>({ epoch: 0, open: true })

function Leaf({ value }: { value: unknown }) {
  if (typeof value === 'string') return <span className="vw-j-string break-all">"{value}"</span>
  if (typeof value === 'number') return <span className="vw-j-number">{String(value)}</span>
  return <span className="vw-j-key">{String(value)}</span>
}

function Node({ name, value, depth }: { name?: string; value: unknown; depth: number }) {
  const branch = value !== null && typeof value === 'object'
  const [open, setOpen] = useState(depth < 1)
  const [shown, setShown] = useState(PAGE)
  const ctl = useContext(TreeControl)
  useEffect(() => {
    if (ctl.epoch > 0) setOpen(ctl.open || depth < 1)
  }, [ctl, depth])
  const label = name !== undefined ? <span className="vw-j-name">{name}</span> : null
  if (!branch) {
    return (
      <li className="flex gap-2 py-0.5 pl-6">
        {label}
        {label ? <span className="text-text-muted">:</span> : null}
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
        className="flex min-h-8 w-full items-center gap-1 rounded-chip text-left hover:bg-glass-hover"
      >
        <ChevronRight className={`size-5 shrink-0 text-text-muted transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
        {label}
        {label ? <span className="text-text-muted">:</span> : null}
        <span className="text-text-muted">{summary(value)}</span>
      </button>
      {open ? (
        <ul className="ml-3 border-l border-hairline pl-2">
          {entries.slice(0, shown).map(([k, v]) => (
            <Node key={k} name={k} value={v} depth={depth + 1} />
          ))}
          {entries.length > shown ? (
            <li className="py-1 pl-6">
              <button type="button" className="text-gold underline-offset-4 hover:underline" onClick={() => setShown((s) => s + PAGE)}>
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
    <BytesGate file={file} state={state} retry={state.retry} onDownload={onDownload}>
      {(bytes) => <JsonBody file={file} bytes={bytes} />}
    </BytesGate>
  )
}

/** The text with folds (like the boards), or the tree; `lead` goes first on the top line (the way back, inside a ZIP). */
export function JsonBody({ file, bytes, lead }: { file: Pick<LibFile, 'ext' | 'name' | 'kind'>; bytes: Uint8Array; lead?: ReactNode }) {
  const text = useMemo(() => decodeText(bytes), [bytes])
  const parsed = useMemo(() => parseJson(text, file.ext), [text, file.ext])
  const [mode, setMode] = useState<'raw' | 'tree'>('raw')
  const effective = parsed.ok ? mode : 'raw'
  const view = useRef<EditorView | null>(null)
  const [tree, setTree] = useState({ epoch: 0, open: true })
  useReportExtra({ icon: 'lines', text: `${formatCount(lineCount(text))} lines` })
  const actions = useMemo<BarAction[]>(
    () => [
      {
        id: 'fold',
        label: 'Fold all',
        icon: <ChevronsDownUp {...ICON} aria-hidden="true" />,
        onClick: () => (effective === 'tree' ? setTree((t) => ({ epoch: t.epoch + 1, open: false })) : view.current && foldAll(view.current)),
      },
      {
        id: 'unfold',
        label: 'Unfold all',
        icon: <ChevronsUpDown {...ICON} aria-hidden="true" />,
        onClick: () => (effective === 'tree' ? setTree((t) => ({ epoch: t.epoch + 1, open: true })) : view.current && unfoldAll(view.current)),
      },
      copyAction(text),
    ],
    [effective, text],
  )
  useReportActions(actions)
  return (
    <>
      <div className="d-tools">
        {lead}
        <span className="label v-clip max-md:hidden">{file.name}</span>
        <span className="v-muted small flex-none">{kindLine(file)}</span>
        {parsed.ok ? (
          parsed.lines ? (
            <span className="v-muted small flex-none">One value per line</span>
          ) : null
        ) : (
          <span className="small flex-none text-warn" role="status">
            Can't show it as a tree: {parsed.message}
          </span>
        )}
        <span className="grow" />
        {parsed.ok ? (
          <ToolButton label="Show as tree" pressed={effective === 'tree'} onClick={() => setMode((m) => (m === 'tree' ? 'raw' : 'tree'))}>
            <ListTree {...ICON} aria-hidden="true" />
          </ToolButton>
        ) : null}
        {effective === 'raw' ? (
          <ToolButton label="Find in file" onClick={() => view.current && openSearchPanel(view.current)}>
            <Search {...ICON} aria-hidden="true" />
          </ToolButton>
        ) : null}
      </div>
      {effective === 'tree' && parsed.ok ? (
        <div className="d-scroll v-scroll">
          <TreeControl.Provider value={tree}>
            <ul className="vw-tree p-5" data-testid="json-tree">
              <Node value={parsed.value} depth={0} />
            </ul>
          </TreeControl.Provider>
        </div>
      ) : (
        <div className="d-scroll">
          <CodeView text={text} language="json" wrap={false} fold viewRef={view} label={file.name} />
        </div>
      )}
    </>
  )
}
