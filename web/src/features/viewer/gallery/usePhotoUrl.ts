import { useEffect, useState } from 'react'
import type { LibFile } from '@/features/library/types'
import { OpenError, problemOf, type OpenProblem } from '../errors'
import { readAll } from '../ranges'
import { useFileStream } from '../useFileStream'
import { displayable } from './heic'

const TYPE_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif',
}

export type PhotoState =
  | { status: 'loading'; done: number; total: number }
  | { status: 'ready'; url: string; converted: boolean }
  | { status: 'error'; problem: OpenProblem }

/**
 * Reads a photo through the file reader (so progress can be shown), makes an object address for <img>, and converts
 * HEIC for display when the browser cannot show it. `enabled` is false for slides far from the current one.
 */
export function usePhotoUrl(file: LibFile, enabled: boolean): PhotoState & { retry: () => void } {
  const stream = useFileStream(enabled ? file : undefined)
  const [state, setState] = useState<PhotoState>({ status: 'loading', done: 0, total: file.size })
  const [attempt, setAttempt] = useState(0)
  const streamUrl = stream.status === 'ready' ? stream.stream.url : null

  useEffect(() => {
    if (stream.status === 'error') setState({ status: 'error', problem: stream.problem })
  }, [stream])

  useEffect(() => {
    if (!enabled || !streamUrl) return
    const ctl = new AbortController()
    let made: string | undefined
    setState({ status: 'loading', done: 0, total: file.size })
    ;(async () => {
      try {
        const bytes = await readAll(streamUrl, file.size, {
          signal: ctl.signal,
          onProgress: (done, total) => setState({ status: 'loading', done, total }),
        })
        const type = TYPE_BY_EXT[file.ext] ?? (file.type.startsWith('image/') ? file.type : 'application/octet-stream')
        const { blob, converted } = await displayable(new Blob([bytes], { type }), file.ext)
        if (ctl.signal.aborted) return
        made = URL.createObjectURL(blob)
        setState({ status: 'ready', url: made, converted })
      } catch (e) {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return
        setState({ status: 'error', problem: e instanceof OpenError ? e.problem : problemOf(e) })
      }
    })()
    return () => {
      ctl.abort()
      if (made) URL.revokeObjectURL(made)
    }
  }, [enabled, streamUrl, file.id, file.size, file.ext, file.type, attempt])

  return {
    ...state,
    retry: () => {
      setAttempt((n) => n + 1)
      stream.retry()
    },
  }
}
