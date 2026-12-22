import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibFile } from '@/features/library/types'
import { makeFile } from '@/features/viewer/fixtures'

const h = vi.hoisted(() => ({
  signOut: [] as (() => void)[],
  head: vi.fn((_url: string, _size: number) => Promise.resolve(new Uint8Array(1))),
  save: vi.fn((_id: string, _tags: object) => Promise.resolve()),
}))
vi.mock('@/features/library/cleanup', () => ({ onSignOut: (fn: () => void) => h.signOut.push(fn) }))
vi.mock('@/features/viewer/lib', () => ({
  openStream: (f: { id: string }) => Promise.resolve({ url: `/stream/${f.id}`, forget: () => undefined }),
  saveTrackTags: h.save,
}))
vi.mock('@/features/viewer/audio/tags', async (orig) => ({
  ...(await orig<typeof import('@/features/viewer/audio/tags')>()),
  readAudioHead: h.head,
  parseAudioTags: () => Promise.resolve({ title: 'Clair de lune', artist: 'Debussy' }),
}))
// p-queue checks Node's EventTarget, which the jsdom test window replaces; in a browser it is fine.
vi.mock('p-queue', () => ({
  default: class {
    add<T>(fn: () => Promise<T>) {
      return fn()
    }
    clear() {}
  },
}))

import { trackInfoOf, usePrefetchInfo } from './info'

const songs = (n: number, over: Partial<LibFile> = {}) => Array.from({ length: n }, (_, i) => makeFile({ id: String(i).padStart(22, 's'), name: `${i}.mp3`, ...over }))

beforeEach(() => {
  for (const fn of h.signOut) fn() // a new visit
  h.head.mockClear()
  h.save.mockClear()
})

describe('what listing the music costs', () => {
  it('a phone reads no song just to list it', () => {
    renderHook(() => usePrefetchInfo(songs(5), true))
    expect(h.head).not.toHaveBeenCalled()
  })

  it('a computer reads songs added before their tags were kept, and keeps what they say', async () => {
    renderHook(() => usePrefetchInfo(songs(2), false))
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2))
    expect(h.save.mock.calls[0]![1]).toMatchObject({ title: 'Clair de lune', artist: 'Debussy' })
  })

  it('never reads a song whose tags are known, also when it has none', () => {
    renderHook(() => usePrefetchInfo([...songs(1, { title: 'Known' }), ...songs(2, { title: '' }).slice(1)], false))
    expect(h.head).not.toHaveBeenCalled()
  })

  it('reads at most so many a visit, however often the list changes', async () => {
    const all = songs(9)
    const { rerender } = renderHook(({ list }) => usePrefetchInfo(list, false, 3), { initialProps: { list: all } })
    rerender({ list: all.slice(3) })
    rerender({ list: [...all] })
    await waitFor(() => expect(h.head).toHaveBeenCalledTimes(3))
  })

  it('a song that could not be read is not marked as having no tags', async () => {
    h.head.mockRejectedValueOnce(new Error('offline'))
    renderHook(() => usePrefetchInfo(songs(1), false))
    await waitFor(() => expect(h.head).toHaveBeenCalled())
    await Promise.resolve()
    expect(h.save).not.toHaveBeenCalled()
  })
})

it('shows the kept title, else the file name', () => {
  expect(trackInfoOf(makeFile({ name: '01 - a.mp3', title: 'Gymnopédie', artist: 'Satie', dur: 185 }))).toEqual({ title: 'Gymnopédie', artist: 'Satie', album: undefined, duration: 185 })
  expect(trackInfoOf(makeFile({ name: '01 - Nocturne.mp3', title: '' })).title).toBe('Nocturne')
})
