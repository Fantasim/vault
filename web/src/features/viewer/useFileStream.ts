import { useCallback, useEffect, useRef, useState } from 'react'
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
 * `light`: read its light copy (features/light) when it has one.
 * `fail(problem)` is for the viewer itself (a video that cannot be read, a PDF that is damaged).
 */
export function useFileStream(file: LibFile | undefined, light = false): StreamState & {
  retry: () => void
  fail: (p: OpenProblem) => void
} {
  const [state, setState] = useState<StreamState>({ status: 'opening' })
  const [attempt, setAttempt] = useState(0)
  const id = file?.id

  // What is open now. Switching between a file and its light copy keeps it until the other one is ready, so the player (and
  // the focus on its buttons) stays on screen.
  const held = useRef<OpenedStream | null>(null)
  useEffect(
    () => () => {
      held.current?.forget()
      held.current = null
    },
    [id, attempt],
  )

  useEffect(() => {
    if (!id || !file) return
    let cancelled = false
    if (!held.current) setState({ status: 'opening' })
    lib
      .openStream(file, { light })
      .then((s) => {
        if (cancelled) {
          s.forget()
          return
        }
        held.current?.forget()
        held.current = s
        setState({ status: 'ready', stream: s })
      })
      .catch((e: unknown) => {
        if (!cancelled) setState({ status: 'error', problem: problemOf(e) })
      })
    return () => {
      cancelled = true
    }
    // The file object changes identity whenever the index refreshes; its id is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, attempt, light])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const fail = useCallback((problem: OpenProblem) => setState({ status: 'error', problem }), [])
  return { ...state, retry, fail }
}
