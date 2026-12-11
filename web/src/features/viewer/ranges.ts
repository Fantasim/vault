import { OpenError, problemForStatus } from './errors'

/** Reads bytes [start, end] (inclusive) of an opened file through its stream address. */
export async function readRange(url: string, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
  let resp: Response
  try {
    resp = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new OpenError('unreachable')
  }
  if (!resp.ok) throw new OpenError(problemForStatus(resp.status))
  return new Uint8Array(await resp.arrayBuffer())
}

/** Reads the whole file in order, calling `onProgress(done, total)` as pieces arrive. For files within the show limit. */
export async function readAll(
  url: string,
  size: number,
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Uint8Array(size)
  if (size === 0) return out
  const STEP = 4 * 1024 * 1024
  let done = 0
  while (done < size) {
    const end = Math.min(size, done + STEP) - 1
    const part = await readRange(url, done, end, opts.signal)
    out.set(part, done)
    done += part.length
    if (part.length === 0) throw new OpenError('other')
    opts.onProgress?.(done, size)
  }
  return out
}
