// A small counting semaphore: bounds how many 4 MiB pieces are held in memory at once while a file is checked.

export type Slots = {
  /** Waits for a free place; the returned function gives it back (call it once). Rejects when `signal` aborts. */
  take(signal?: AbortSignal): Promise<() => void>
  readonly size: number
}

function readCores(): number | undefined {
  return globalThis.navigator?.hardwareConcurrency
}

/** Pieces hashed at once: one per core, but 2 to 4 (each one holds 4 MiB). 3 where the core count is unknown (NaN). */
export function hashConcurrency(cores: number = readCores() ?? NaN): number {
  const n = typeof cores === 'number' && Number.isFinite(cores) && cores > 0 ? Math.floor(cores) : 3
  return Math.min(4, Math.max(2, n))
}

export function createSlots(size: number = hashConcurrency()): Slots {
  let free = Math.max(1, Math.floor(size))
  const waiting: { grant: () => void }[] = []
  const give = () => {
    const next = waiting.shift()
    if (next) next.grant()
    else free++
  }
  const grantNow = () => {
    let released = false
    return () => {
      if (released) return
      released = true
      give()
    }
  }
  return {
    size: Math.max(1, Math.floor(size)),
    take(signal) {
      if (signal?.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      if (free > 0) {
        free--
        return Promise.resolve(grantNow())
      }
      return new Promise<() => void>((resolve, reject) => {
        const onAbort = () => {
          const at = waiting.indexOf(entry)
          if (at >= 0) waiting.splice(at, 1)
          reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
        }
        const entry = {
          grant: () => {
            signal?.removeEventListener('abort', onAbort)
            resolve(grantNow())
          },
        }
        waiting.push(entry)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
    },
  }
}
