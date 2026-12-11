import { createContext, useContext, useLayoutEffect } from 'react'
import type { LibFile } from '@/features/library/types'
import { tooLargeToShow, viewerType } from './limits'

/**
 * How big the viewer window is. A small file opens in a window sized to it, over the page; only content that is
 * big both ways (or a PDF) takes the whole screen. On a phone the window is always the whole screen.
 *
 * - width: `sm` about 70 characters of code, `md` about 110, `lg` anything wider
 * - tall: the content needs (nearly) the whole height, so the window gets a fixed height and the viewer scrolls
 *   inside it; otherwise the window is as tall as its content
 */
export interface Fit {
  width: 'sm' | 'md' | 'lg'
  tall: boolean
}

export const FULL: Fit = { width: 'lg', tall: true }

export function isFull(f: Fit): boolean {
  return f.width === 'lg' && f.tall
}

/** Lines that fit in a window without making it "tall" */
const SHORT_LINES = 26

/** Line count and longest line of a text, in one pass (tabs count as 4). Stops measuring after `cap` lines. */
export function measureText(text: string, cap = 200_000): { lines: number; longest: number } {
  let lines = 1
  let longest = 0
  let cur = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 10) {
      if (cur > longest) longest = cur
      cur = 0
      if (++lines > cap) break
    } else if (c !== 13) cur += c === 9 ? 4 : 1
  }
  if (cur > longest) longest = cur
  return { lines, longest }
}

/** The window for a text shown as code (monospace). Wrapped text never needs more than the middle width. */
export function fitForText(text: string, wrap = false): Fit {
  const { lines, longest } = measureText(text)
  const width: Fit['width'] = longest <= 72 ? 'sm' : longest <= 112 || wrap ? 'md' : 'lg'
  const visualLines = wrap ? lines + Math.floor(longest / 100) : lines
  return { width, tall: visualLines > SHORT_LINES }
}

/** First guess, before the content is read: from the kind of viewer and the size of the file. */
export function guessFit(file: Pick<LibFile, 'ext' | 'kind' | 'size'>): Fit {
  if (tooLargeToShow(file)) return { width: 'sm', tall: false }
  const type = viewerType(file)
  switch (type) {
    case 'pdf':
      return FULL
    case 'unsupported':
    case 'audio':
      return { width: 'sm', tall: false }
    case 'zip':
      return { width: 'md', tall: true }
    case 'csv':
      return file.size < 2_000 ? { width: 'md', tall: false } : FULL
    case 'markdown':
      return { width: 'md', tall: file.size > 2_500 }
    default:
      // text, code, json: about 40 bytes a line on average
      if (file.size < 1_000) return { width: 'sm', tall: false }
      if (file.size < 8_000) return { width: 'md', tall: true }
      return FULL
  }
}

export const FitContext = createContext<((f: Fit) => void) | null>(null)

/** A viewer tells the window how big its content is, once it knows. */
export function useReportFit(fit: Fit | null): void {
  const report = useContext(FitContext)
  const key = fit ? `${fit.width}:${fit.tall}` : ''
  useLayoutEffect(() => {
    if (fit && report) report(fit)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, report])
}
