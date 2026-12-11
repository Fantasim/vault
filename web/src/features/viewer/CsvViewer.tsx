import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { FileText, Search, TriangleAlert } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ScrollArea, Segmented } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import type { LibFile } from '@/features/library/types'
import { BytesGate } from './BytesGate'
import { ICON } from './chrome'
import { CodeView } from './code/CodeView'
import { useReportActions, useReportExtra } from './extras'
import { formatCount } from './facts'
import { CSV_ROW_LIMIT } from './limits'
import { columnWidths, numericColumns, parseCsvAsync, type CsvTable } from './csv'
import { DocMessage, Opening } from './Screens'
import { decodeText } from './text'
import { ToolButton, copyAction } from './tools'
import { useBytes, type FileSource } from './useBytes'

const ROW_H = 48
const NUMBER_COLUMN = '56px'

export function CsvViewer({ file, source, onDownload }: { file: LibFile; source: FileSource; onDownload: () => void }) {
  const state = useBytes(source)
  return (
    <BytesGate file={file} state={state} retry={state.retry} onDownload={onDownload}>
      {(bytes) => <CsvBody file={file} bytes={bytes} />}
    </BytesGate>
  )
}

/** The table, or the text it was read from; `lead` goes first on the top line (the way back, inside a ZIP). */
export function CsvBody({ file, bytes, lead }: { file: Pick<LibFile, 'ext' | 'name' | 'size'>; bytes: Uint8Array; lead?: ReactNode }) {
  const [table, setTable] = useState<CsvTable | null>(null)
  const [failed, setFailed] = useState(false)
  const [mode, setMode] = useState<'table' | 'source'>('table')
  const text = useMemo(() => decodeText(bytes), [bytes])
  const view = useRef<EditorView | null>(null)
  useEffect(() => {
    let cancelled = false
    setTable(null)
    parseCsvAsync(text, file.ext).then(
      (t) => !cancelled && setTable(t),
      () => !cancelled && setFailed(true),
    )
    return () => {
      cancelled = true
    }
  }, [text, file.ext])
  const columns = table ? Math.max(table.header.length, ...table.rows.slice(0, 60).map((r) => r.length)) : 0
  const rowsText = table ? `${formatCount(table.rows.length)} ${table.rows.length === 1 ? 'row' : 'rows'}` : ''
  const columnsText = `${columns} ${columns === 1 ? 'column' : 'columns'}`
  const count = `${rowsText} · ${columnsText}`
  useReportExtra(table ? { icon: 'rows', text: count } : null)
  useReportActions(useMemo(() => [copyAction(text)], [text]))
  if (failed) {
    return (
      <DocMessage file={file} icon={<FileText />} tone="warn" title="Can't show this as a table">
        This file could not be read as a table.
      </DocMessage>
    )
  }
  if (!table) return <Opening file={file} label="Reading the table…" />
  return (
    <>
      <div className="d-tools">
        {lead}
        <Segmented
          aria-label="Show as"
          value={mode}
          onValueChange={setMode}
          options={[
            { value: 'table', label: 'Table' },
            { value: 'source', label: 'Source' },
          ]}
        />
        <span className="v-muted small whitespace-nowrap tabular-nums" data-testid="csv-count">
          {rowsText}
          <span className="max-md:hidden"> · {columnsText}</span>
        </span>
        <span className="grow" />
        {mode === 'source' ? (
          <ToolButton label="Find in file" onClick={() => view.current && openSearchPanel(view.current)}>
            <Search {...ICON} aria-hidden="true" />
          </ToolButton>
        ) : null}
      </div>
      {mode === 'table' && table.truncated ? (
        <div className="v-banner v-banner--warn m-3 flex-none" role="status">
          <TriangleAlert size={22} strokeWidth={1.75} aria-hidden="true" />
          <span>Showing the first {formatCount(CSV_ROW_LIMIT)} rows. Download the file to see all of them.</span>
        </div>
      ) : null}
      {mode === 'table' ? (
        <CsvTableView table={table} />
      ) : (
        <div className="d-scroll">
          <CodeView text={text} language="plain" wrap={false} viewRef={view} label={file.name} />
        </div>
      )}
    </>
  )
}

/** The rows, read from the top: the header stays pinned, the rows scroll under it and fade at the foot. */
export function CsvTableView({ table }: { table: CsvTable }) {
  const scroller = useRef<HTMLDivElement>(null)
  const widths = useMemo(() => columnWidths(table), [table])
  const numeric = useMemo(() => numericColumns(table), [table])
  const rows = table.rows
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_H,
    overscan: 14,
  })
  // Columns share the width when there is room (1fr), and keep their own minimum when there is not: then the table scrolls sideways.
  const template = `${NUMBER_COLUMN} ${widths.map((w) => `minmax(${w}ch, 1fr)`).join(' ')}`
  const totalWidth = `calc(${NUMBER_COLUMN} + ${widths.reduce((a, b) => a + b, 0)}ch)`
  return (
    <div className="d-scroll vw-hscroll flex flex-col">
      <div role="table" aria-rowcount={rows.length + 1} style={{ minWidth: totalWidth }} className="d-grid flex min-h-0 flex-1 flex-col">
        <div role="row" className="d-grid-head grid flex-none" style={{ gridTemplateColumns: template }}>
          <span role="columnheader" aria-label="Row" />
          {widths.map((_, c) => (
            <span key={c} role="columnheader" className={cn('truncate', numeric[c] && 'text-right')}>
              {table.header[c] ?? ''}
            </span>
          ))}
        </div>
        <ScrollArea ref={scroller} className="min-h-0 flex-1" role="region" aria-label="Table" tabIndex={0}>
          <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
            {virt.getVirtualItems().map((v) => {
              const r = rows[v.index]!
              return (
                <div
                  key={v.key}
                  role="row"
                  aria-rowindex={v.index + 2}
                  className="d-grid-row absolute left-0 grid w-full items-center tabular-nums"
                  style={{ gridTemplateColumns: template, height: ROW_H, transform: `translateY(${v.start}px)` }}
                >
                  <span role="cell" className="d-grid-ln">
                    {v.index + 1}
                  </span>
                  {widths.map((_, c) => (
                    <span key={c} role="cell" className={cn('truncate', numeric[c] && 'text-right')} title={r[c] ?? ''}>
                      {r[c] ?? ''}
                    </span>
                  ))}
                </div>
              )
            })}
          </div>
        </ScrollArea>
      </div>
    </div>
  )
}
