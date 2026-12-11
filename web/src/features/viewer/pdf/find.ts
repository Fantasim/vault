import type { PDFDocumentProxy } from 'pdfjs-dist'

export type FindResult = { query: string; pages: number[] }

const cache = new WeakMap<PDFDocumentProxy, Map<number, string>>()

async function pageText(doc: PDFDocumentProxy, n: number): Promise<string> {
  let m = cache.get(doc)
  if (!m) cache.set(doc, (m = new Map()))
  const hit = m.get(n)
  if (hit !== undefined) return hit
  const page = await doc.getPage(n)
  const content = await page.getTextContent()
  const text = content.items.map((i) => ('str' in i ? i.str : '')).join(' ')
  m.set(n, text)
  return text
}

/** Pages that contain the text (case and accents ignored). Reads page text one page at a time. */
export async function findInDocument(doc: PDFDocumentProxy, query: string): Promise<FindResult> {
  const q = normalise(query)
  const pages: number[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    if (normalise(await pageText(doc, n)).includes(q)) pages.push(n)
  }
  return { query, pages }
}

export function normalise(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}
