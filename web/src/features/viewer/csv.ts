import Papa from 'papaparse'
import { CSV_ROW_LIMIT } from './limits'

export type CsvTable = {
  header: string[]
  rows: string[][]
  delimiter: string
  /** More rows exist than the page shows */
  truncated: boolean
}

const DELIMITER_WORDS: Record<string, string> = {
  ',': 'comma-separated',
  '\t': 'tab-separated',
  ';': 'semicolon-separated',
  '|': 'pipe-separated',
}

export function delimiterWords(d: string): string {
  return DELIMITER_WORDS[d] ?? 'separated'
}

/** Parses CSV or TSV text (delimiter detected unless the extension says tab). Pure and synchronous. */
export function parseCsv(text: string, ext = 'csv'): CsvTable {
  const res = Papa.parse<string[]>(text, {
    delimiter: ext === 'tsv' ? '\t' : '',
    delimitersToGuess: [',', ';', '\t', '|'],
    skipEmptyLines: 'greedy',
    preview: CSV_ROW_LIMIT + 2, // header + rows + one more to know there is more
  })
  const all = res.data.filter((r): r is string[] => Array.isArray(r))
  const header = all[0] ?? []
  const body = all.slice(1)
  const truncated = body.length > CSV_ROW_LIMIT
  return {
    header,
    rows: truncated ? body.slice(0, CSV_ROW_LIMIT) : body,
    delimiter: res.meta.delimiter || ',',
    truncated,
  }
}

/** Parses in a worker when the browser has them (the page stays smooth); falls back to the page itself. */
export function parseCsvAsync(text: string, ext = 'csv'): Promise<CsvTable> {
  if (typeof Worker === 'undefined') return Promise.resolve(parseCsv(text, ext))
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(new URL('./csv.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      resolve(parseCsv(text, ext))
      return
    }
    worker.onmessage = (e: MessageEvent<CsvTable>) => {
      worker.terminate()
      resolve(e.data)
    }
    worker.onerror = () => {
      worker.terminate()
      try {
        resolve(parseCsv(text, ext))
      } catch (err) {
        reject(err)
      }
    }
    worker.postMessage({ text, ext })
  })
}

/** Columns whose values are mostly numbers are right-aligned. */
export function numericColumns(table: CsvTable, sample = 200): boolean[] {
  const n = Math.max(table.header.length, ...table.rows.slice(0, sample).map((r) => r.length))
  const out: boolean[] = []
  const rx = /^[-+]?[\d\s.,']+%?$/
  for (let c = 0; c < n; c++) {
    let seen = 0
    let num = 0
    for (let r = 0; r < Math.min(sample, table.rows.length); r++) {
      const v = (table.rows[r]![c] ?? '').trim()
      if (v === '') continue
      seen++
      if (rx.test(v)) num++
    }
    out.push(seen > 0 && num / seen >= 0.9)
  }
  return out
}

/** Column widths in `ch`, from the header and the first rows (plus room for the cell padding), kept between 10 and 40. */
export function columnWidths(table: CsvTable, sample = 60): number[] {
  const n = Math.max(table.header.length, ...table.rows.slice(0, sample).map((r) => r.length))
  const out: number[] = []
  for (let c = 0; c < n; c++) {
    let w = (table.header[c] ?? '').length
    for (let r = 0; r < Math.min(sample, table.rows.length); r++) w = Math.max(w, (table.rows[r]![c] ?? '').length)
    out.push(Math.min(40, Math.max(10, w + 5)))
  }
  return out
}
