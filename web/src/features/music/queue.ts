// The play queue as plain data, so the rules (shuffle, repeat, "add to queue") are testable without audio.

export type Repeat = 'off' | 'playlist' | 'one'

export interface Queue {
  /** File ids in the order they were given (the playlist) plus anything added later */
  items: string[]
  /** Play order as indexes into `items` (a permutation; sorted unless shuffled) */
  order: number[]
  /** Position inside `order` of the track now playing; -1 when nothing is */
  pos: number
  shuffle: boolean
  repeat: Repeat
}

export const emptyQueue = (): Queue => ({ items: [], order: [], pos: -1, shuffle: false, repeat: 'off' })

function shuffled(n: number, first: number | undefined, rng: () => number): number[] {
  const a = Array.from({ length: n }, (_, i) => i).filter((i) => i !== first)
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return first === undefined ? a : [first, ...a]
}

/** A new queue from a playlist. `start` is the item to play first (with shuffle it still plays first). */
export function makeQueue(ids: string[], start: number, shuffle: boolean, repeat: Repeat = 'off', rng: () => number = Math.random): Queue {
  if (ids.length === 0) return { ...emptyQueue(), shuffle, repeat }
  const s = Math.min(Math.max(start, 0), ids.length - 1)
  const order = shuffle ? shuffled(ids.length, s, rng) : ids.map((_, i) => i)
  return { items: [...ids], order, pos: shuffle ? 0 : s, shuffle, repeat }
}

export function currentId(q: Queue): string | undefined {
  const i = q.order[q.pos]
  return i === undefined ? undefined : q.items[i]
}

/** Ids still to come after the current one (the "Up next" list), in play order. */
export function upNext(q: Queue): string[] {
  return q.order.slice(q.pos + 1).map((i) => q.items[i]!)
}

/**
 * Moves on. `auto` is true when a track ended by itself (repeat "one" repeats it; the end of the queue stops unless
 * repeat is "playlist"), false for the Next / Previous buttons.
 */
export function step(q: Queue, dir: 1 | -1, auto: boolean, alive: (id: string) => boolean = () => true): Queue | null {
  if (q.pos < 0 || q.order.length === 0) return null
  if (auto && q.repeat === 'one' && alive(currentId(q)!)) return q
  const n = q.order.length
  let pos = q.pos
  for (let tried = 0; tried < n; tried++) {
    pos += dir
    if (pos >= n) {
      if (q.repeat !== 'playlist') return null // the end of the queue: stop
      pos = 0
    } else if (pos < 0) {
      if (q.repeat !== 'playlist') return auto ? null : { ...q, pos: 0 } // Previous at the start replays the first track
      pos = n - 1
    }
    if (alive(q.items[q.order[pos]!]!)) return { ...q, pos }
  }
  return null
}

/** Adds a file at the end of the queue ("Add to queue"). */
export function append(q: Queue, id: string): Queue {
  const items = [...q.items, id]
  const order = [...q.order, items.length - 1]
  return { ...q, items, order, pos: q.pos < 0 ? 0 : q.pos }
}

/** Turns shuffle on or off keeping the current track playing. */
export function setShuffle(q: Queue, on: boolean, rng: () => number = Math.random): Queue {
  if (q.shuffle === on) return q
  if (q.pos < 0) return { ...q, shuffle: on }
  const cur = q.order[q.pos]!
  if (on) {
    const rest = shuffled(q.items.length, cur, rng)
    return { ...q, shuffle: true, order: rest, pos: 0 }
  }
  const order = q.items.map((_, i) => i)
  return { ...q, shuffle: false, order, pos: cur }
}

export function nextRepeat(r: Repeat): Repeat {
  return r === 'off' ? 'playlist' : r === 'playlist' ? 'one' : 'off'
}

export const REPEAT_LABEL: Record<Repeat, string> = {
  off: 'Repeat: off',
  playlist: 'Repeat playlist',
  one: 'Repeat this track',
}
