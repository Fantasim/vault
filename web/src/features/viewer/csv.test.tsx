import { render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import { CsvTableView } from './CsvViewer'
import { columnWidths, delimiterWords, numericColumns, parseCsv } from './csv'
import { CSV_ROW_LIMIT } from './limits'

describe('parseCsv', () => {
  it('detects commas, semicolons, tabs and pipes', () => {
    expect(parseCsv('a,b\n1,2\n').delimiter).toBe(',')
    expect(parseCsv('a;b\n1;2\n').delimiter).toBe(';')
    expect(parseCsv('a\tb\n1\t2\n').delimiter).toBe('\t')
    expect(parseCsv('a|b\n1|2\n').delimiter).toBe('|')
    expect(delimiterWords('\t')).toBe('tab-separated')
  })

  it('takes the first line as the header and handles quotes and blank lines', () => {
    const t = parseCsv('name,note\n"Smith, J","say ""hi"""\n\nLéa,ok\n')
    expect(t.header).toEqual(['name', 'note'])
    expect(t.rows).toEqual([['Smith, J', 'say "hi"'], ['Léa', 'ok']])
    expect(t.truncated).toBe(false)
  })

  it('reads a .tsv as tab-separated even when commas are everywhere', () => {
    const t = parseCsv('a,b\tc\n1,2\t3\n', 'tsv')
    expect(t.header).toEqual(['a,b', 'c'])
  })

  it('reads 100 000 rows without trouble and says when there are more', () => {
    const lines = ['id,amount,label']
    for (let i = 0; i < CSV_ROW_LIMIT; i++) lines.push(`${i},${(i * 1.5).toFixed(2)},row ${i}`)
    const exact = parseCsv(lines.join('\n'))
    expect(exact.rows).toHaveLength(CSV_ROW_LIMIT)
    expect(exact.truncated).toBe(false)
    lines.push('x,1,extra')
    const over = parseCsv(lines.join('\n'))
    expect(over.rows).toHaveLength(CSV_ROW_LIMIT)
    expect(over.truncated).toBe(true)
  })

  it('finds numeric columns and sensible widths', () => {
    const t = parseCsv('item,price,note\nbread,1.20,fresh\nmilk,0.95,"a much longer note than the others here"\n')
    expect(numericColumns(t)).toEqual([false, true, false])
    const w = columnWidths(t)
    expect(w[0]).toBeGreaterThanOrEqual(8)
    expect(w[2]).toBe(40)
  })
})

describe('CsvTableView (virtualized)', () => {
  beforeAll(() => {
    // A real browser measures the scroll box; jsdom has no layout, so give every element a size.
    Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get: () => 400 })
    Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get: () => 800 })
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  })

  it('draws only the rows on screen out of 100 000, with the count in the footer', () => {
    const rows = Array.from({ length: CSV_ROW_LIMIT }, (_, i) => [String(i), `row ${i}`])
    render(<CsvTableView table={{ header: ['id', 'label'], rows, delimiter: ',', truncated: false }} />)
    const drawn = document.querySelectorAll('[role="row"]').length
    expect(drawn).toBeGreaterThan(5)
    expect(drawn).toBeLessThan(80)
    expect(screen.getByTestId('csv-count').textContent).toBe('100,000 rows · comma-separated')
  })

  it('says when only the first rows are shown', () => {
    render(<CsvTableView table={{ header: ['a'], rows: [['1']], delimiter: ';', truncated: true }} />)
    expect(screen.getByText(/Showing the first 100.000 rows/)).toBeTruthy()
    expect(screen.getByTestId('csv-count').textContent).toContain('semicolon-separated')
  })
})

