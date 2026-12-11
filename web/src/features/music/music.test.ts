import { beforeEach, describe, expect, it } from 'vitest'
import { makeFile } from '@/features/viewer/fixtures'
import { append, currentId, makeQueue, nextRepeat, setShuffle, step, upNext } from './queue'
import { resolver, selectCurrentId, usePlayer } from './store'

const ids = ['a', 'b', 'c', 'd']
const seq = (values: number[]) => {
  let i = 0
  return () => values[i++ % values.length]!
}

describe('the play queue', () => {
  it('plays in order from the chosen track', () => {
    const q = makeQueue(ids, 1, false)
    expect(currentId(q)).toBe('b')
    expect(upNext(q)).toEqual(['c', 'd'])
  })

  it('with shuffle the chosen track plays first and every track plays once', () => {
    const q = makeQueue(ids, 2, true, 'off', seq([0.1, 0.9, 0.5]))
    expect(currentId(q)).toBe('c')
    expect([currentId(q), ...upNext(q)].sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('moves on and stops at the end unless repeating the playlist', () => {
    let q = makeQueue(ids, 3, false)
    expect(step(q, 1, true)).toBeNull()
    expect(step(q, 1, false)).toBeNull()
    q = { ...q, repeat: 'playlist' }
    expect(currentId(step(q, 1, true)!)).toBe('a')
    const first = { ...makeQueue(ids, 0, false), repeat: 'playlist' as const }
    expect(currentId(step(first, -1, false)!)).toBe('d')
  })

  it('repeat one replays the track when it ends by itself, but Next still moves on', () => {
    const q = { ...makeQueue(ids, 1, false), repeat: 'one' as const }
    expect(currentId(step(q, 1, true)!)).toBe('b')
    expect(currentId(step(q, 1, false)!)).toBe('c')
  })

  it('Previous at the very start stays on the first track', () => {
    const q = makeQueue(ids, 0, false)
    expect(currentId(step(q, -1, false)!)).toBe('a')
    expect(step(q, -1, true)).toBeNull()
  })

  it('skips tracks that are gone', () => {
    const q = makeQueue(ids, 0, false)
    expect(currentId(step(q, 1, true, (id) => id !== 'b')!)).toBe('c')
    expect(step(q, 1, true, () => false)).toBeNull()
  })

  it('adds to the end of the queue, and turns shuffle on and off without changing the track', () => {
    let q = makeQueue(ids, 1, false)
    q = append(q, 'z')
    expect(upNext(q)).toEqual(['c', 'd', 'z'])
    const s = setShuffle(q, true, seq([0.3, 0.6, 0.1]))
    expect(currentId(s)).toBe('b')
    expect(s.shuffle).toBe(true)
    const back = setShuffle(s, false)
    expect(currentId(back)).toBe('b')
    expect(upNext(back)).toEqual(['c', 'd', 'z'])
  })

  it('cycles repeat modes', () => {
    expect(nextRepeat('off')).toBe('playlist')
    expect(nextRepeat('playlist')).toBe('one')
    expect(nextRepeat('one')).toBe('off')
  })
})

describe('the player store', () => {
  const files = ['a', 'b', 'c'].map((id) => makeFile({ id: id.repeat(22), name: `${id}.flac` }))
  beforeEach(() => {
    usePlayer.getState().stop()
    usePlayer.setState({ position: 0 })
    resolver.alive = () => true
  })

  it('plays a playlist and asks the engine to load the track', () => {
    const before = usePlayer.getState().loadToken
    usePlayer.getState().play(files, 1)
    const s = usePlayer.getState()
    expect(selectCurrentId(s)).toBe(files[1]!.id)
    expect(s.playing).toBe(true)
    expect(s.loadToken).toBe(before + 1)
  })

  it('Next and Previous move through the playlist; the end stops playing', () => {
    const p = usePlayer.getState()
    p.play(files, 1)
    usePlayer.getState().next()
    expect(selectCurrentId(usePlayer.getState())).toBe(files[2]!.id)
    usePlayer.getState().next()
    expect(usePlayer.getState().playing).toBe(false)
    // The queue stays on the last track after the end; Previous goes back one.
    expect(selectCurrentId(usePlayer.getState())).toBe(files[2]!.id)
    usePlayer.getState().prev()
    expect(selectCurrentId(usePlayer.getState())).toBe(files[1]!.id)
  })

  it('Previous replays the track when it has been playing for a few seconds', () => {
    usePlayer.getState().play(files, 1)
    usePlayer.setState({ position: 30 })
    const n = usePlayer.getState().seekTo.n
    usePlayer.getState().prev()
    expect(selectCurrentId(usePlayer.getState())).toBe(files[1]!.id)
    expect(usePlayer.getState().seekTo).toEqual({ to: 0, n: n + 1 })
  })

  it('"Add to queue" does not interrupt, and starts playing when nothing plays', () => {
    usePlayer.getState().enqueue(files[0]!)
    expect(selectCurrentId(usePlayer.getState())).toBe(files[0]!.id)
    expect(usePlayer.getState().playing).toBe(true)
    usePlayer.getState().enqueue(files[2]!)
    expect(selectCurrentId(usePlayer.getState())).toBe(files[0]!.id)
    expect(upNext(usePlayer.getState().queue)).toEqual([files[2]!.id])
  })

  it('skips deleted tracks', () => {
    usePlayer.getState().play(files, 0)
    resolver.alive = (id) => id !== files[1]!.id
    usePlayer.getState().next()
    expect(selectCurrentId(usePlayer.getState())).toBe(files[2]!.id)
  })

  it('pause and play toggle; volume stays between 0 and 1', () => {
    usePlayer.getState().play(files, 0)
    usePlayer.getState().toggle()
    expect(usePlayer.getState().playing).toBe(false)
    usePlayer.getState().setVolume(3)
    expect(usePlayer.getState().volume).toBe(1)
    usePlayer.getState().setVolume(-1)
    expect(usePlayer.getState().volume).toBe(0)
  })
})
