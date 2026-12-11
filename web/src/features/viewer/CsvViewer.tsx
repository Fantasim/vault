import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Opening } from './Screens'
import type { LibFile } from '@/features/library/types'
import { BytesGate, ViewerBar } from './BytesGate'
import { useReportFit } from './fit'
import { CSV_ROW_LIMIT } from './limits'
import { columnWidths, delimiterWords, numericColumns, parseCsvAsync, type CsvTable } from './csv'
import { decodeText } from './text'
import { useBytes, type FileSource } from './useBytes'

const ROW_H = 40

export function CsvViewer({ file, source, onDownload }: { file: LibFile; source: FileSource; onDownload: () => void }) {
  const state = useBytes(source)
  return (
    <BytesGate state={state} retry={state.retry} onDownload={onDownload}>
      {(bytes) => <CsvBody file={file} bytes={bytes} />}
    </BytesGate>
  )
}

export function CsvBody({ file, bytes }: { file: Pick<LibFile, 'ext'>; bytes: Uint8Array }) {
  const [table, setTable] = useState<CsvTable | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    setTable(null)
    parseCsvAsync(decodeText(bytes), file.ext).then(
      (t) => !cancelled && setTable(t),
      () => !cancelled && setFailed(true),
    )
    return () => {
      cancelled = true
    }
  }, [bytes, file.ext])
  if (failed) return <p className="p-6 text-amber">This file could not be read as a table.</p>
  if (!table) return <Opening label="Reading the table…" />
  return <CsvTableView table={table} />
}

export function CsvTableView({ table }: { table: CsvTable }) {
  const scroller = useRef<HTMLDivElement>(null)
  const widths = useMemo(() => columnWidths(table), [table])
  const numeric = useMemo(() => numericColumns(table), [table])
  const rows = table.rows
  const chars = widths.reduce((x, y) => x + y, 0) + 8
  useReportFit({ width: chars <= 72 ? 'sm' : chars <= 112 ? 'md' : 'lg', tall: rows.length > 18 })
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_H,
    overscan: 14,
  })
  // Columns share the width when there is room (1fr), and keep their own minimum when there is not: then the table scrolls sideways.
  const template = `4.5rem ${widths.map((w) => `minmax(${w}ch, 1fr)`).join(' ')}`
  const totalWidth = `calc(4.5rem + ${widths.reduce((a, b) => a + b, 0)}ch)`
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto" role="region" aria-label="Table" tabIndex={0}>
        <div role="table" aria-rowcount={rows.length + 1} style={{ width: '100%', minWidth: totalWidth }} className="text-[0.9375rem]">
          <div
            role="row"
            className="sticky top-0 z-10 grid border-b border-border-strong bg-raise font-semibold"
            style={{ gridTemplateColumns: template }}
          >
            <span role="columnheader" className="px-3 py-2 text-right text-muted">
              #
            </span>
            {widths.map((_, c) => (
              <span key={c} role="columnheader" className={`truncate px-3 py-2 ${numeric[c] ? 'text-right' : ''}`}>
                {table.header[c] ?? ''}
              </span>
            ))}
          </div>
          <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
            {virt.getVirtualItems().map((v) => {
              const r = rows[v.index]!
              return (
                <div
                  key={v.key}
                  role="row"
                  aria-rowindex={v.index + 2}
                  className="absolute left-0 grid w-full items-center border-b border-border tabular-nums odd:bg-surface/60"
                  style={{ gridTemplateColumns: template, height: ROW_H, transform: `translateY(${v.start}px)` }}
                >
                  <span role="cell" className="px-3 text-right text-muted">
                    {v.index + 1}
                  </span>
                  {widths.map((_, c) => (
                    <span key={c} role="cell" className={`truncate px-3 ${numeric[c] ? 'text-right' : ''}`} title={r[c] ?? ''}>
                      {r[c] ?? ''}
                    </span>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <ViewerBar>
        <span className="tabular-nums" data-testid="csv-count">
          {rows.length.toLocaleString('en-GB')} {rows.length === 1 ? 'row' : 'rows'} · {delimiterWords(table.delimiter)}
        </span>
        {table.truncated ? <span className="text-amber">Showing the first {CSV_ROW_LIMIT.toLocaleString('en-GB')} rows</span> : null}
      </ViewerBar>
    </div>
  )
}
