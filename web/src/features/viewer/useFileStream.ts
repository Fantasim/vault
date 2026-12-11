import { useCallback, useEffect, useState } from 'react'
import type { LibFile } from '@/features/library/types'
import { problemOf, type OpenProblem } from './errors'
import * as lib from './lib'

export type OpenedStream = { url: string; forget(): void }

export type StreamState =
  | { status: 'opening' }
  | { status: 'ready'; stream: OpenedStream }
  | { status: 'error'; problem: OpenProblem }

/**
 * Opens a file through the service worker for as long as the viewer is shown, and lets it go afterwards.
 * `fail(problem)` is for the viewer itself (a video that cannot be read, a PDF that is damaged).
 */
export function useFileStream(file: LibFile | undefined): StreamState & {
  retry: () => void
  fail: (p: OpenProblem) => void
} {
  const [state, setState] = useState<StreamState>({ status: 'opening' })
  const [attempt, setAttempt] = useState(0)
  const id = file?.id

  useEffect(() => {
    if (!id || !file) return
    let cancelled = false
    let opened: OpenedStream | undefined
    setState({ status: 'opening' })
    lib
      .openStream(file)
      .then((s) => {
        if (cancelled) {
          s.forget()
          return
        }
        opened = s
        setState({ status: 'ready', stream: s })
      })
      .catch((e: unknown) => {
        if (!cancelled) setState({ status: 'error', problem: problemOf(e) })
      })
    return () => {
      cancelled = true
      opened?.forget()
    }
    // The file object changes identity whenever the index refreshes; its id is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const fail = useCallback((problem: OpenProblem) => setState({ status: 'error', problem }), [])
  return { ...state, retry, fail }
}
