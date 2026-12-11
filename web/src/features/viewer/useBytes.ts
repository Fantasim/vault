import { useCallback, useEffect, useState } from 'react'
import { OpenError, problemOf, type OpenProblem } from './errors'
import { readAll } from './ranges'

export type BytesState =
  | { status: 'loading'; done: number; total: number }
  | { status: 'ready'; bytes: Uint8Array<ArrayBuffer> }
  | { status: 'error'; problem: OpenProblem }

/** Where a viewer reads a file from: the stream address of an opened file, or bytes already in memory (inside a ZIP). */
export type FileSource = {
  size: number
  /** Reads everything (files within the show limit), reporting progress. */
  read(opts: { signal: AbortSignal; onProgress: (done: number, total: number) => void }): Promise<Uint8Array<ArrayBuffer>>
}

export function streamSource(url: string, size: number): FileSource {
  return { size, read: ({ signal, onProgress }) => readAll(url, size, { signal, onProgress }) }
}

export function memorySource(bytes: Uint8Array<ArrayBuffer>): FileSource {
  return { size: bytes.length, read: async () => bytes }
}

/** Reads a whole file for the text-like viewers, with progress for "Opening · 2.1 of 4.2 MB". */
export function useBytes(source: FileSource | undefined): BytesState & { retry: () => void } {
  const [state, setState] = useState<BytesState>({ status: 'loading', done: 0, total: source?.size ?? 0 })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!source) return
    const ctl = new AbortController()
    setState({ status: 'loading', done: 0, total: source.size })
    source
      .read({ signal: ctl.signal, onProgress: (done, total) => setState({ status: 'loading', done, total }) })
      .then((bytes) => {
        if (!ctl.signal.aborted) setState({ status: 'ready', bytes })
      })
      .catch((e: unknown) => {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return
        setState({ status: 'error', problem: e instanceof OpenError ? e.problem : problemOf(e) })
      })
    return () => ctl.abort()
  }, [source, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { ...state, retry }
}
