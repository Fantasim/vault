import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFile } from '@/features/viewer/fixtures'
import type { LibFile, LibFolder } from '@/features/library/types'

const folder: LibFolder = { id: 'P'.repeat(22), parent: '', name: 'Piano', rev: 1 }
const tracks: LibFile[] = [
  makeFile({ id: '1'.repeat(22), name: 'Clair de lune.flac', folder: folder.id, dur: 320 }),
  makeFile({ id: '2'.repeat(22), name: 'Gymnopédie No.1.flac', folder: folder.id, dur: 185 }),
  makeFile({ id: '3'.repeat(22), name: 'Nocturne Op.9 No.2.flac', folder: folder.id, dur: 270 }),
]

const h = vi.hoisted(() => ({ downloads: [] as string[], readHead: vi.fn(() => Promise.resolve(new Uint8Array(1))), save: vi.fn() }))
vi.mock('@/features/viewer/lib', () => ({
  useMusicFolders: () => [{ folder, tracks }],
  useLibrary: () => ({ status: 'ready', folders: new Map([[folder.id, folder]]), files: new Map(tracks.map((t) => [t.id, t])) }),
  useFolderPath: () => [],
  openStream: () => Promise.resolve({ url: '/stream/t/x', forget: () => undefined }),
  loadThumbUrl: () => Promise.resolve(undefined),
  downloadFile: (f: { id: string }) => h.downloads.push(f.id),
  getFile: () => undefined,
  saveTrackTags: h.save,
}))
vi.mock('@/features/viewer/audio/tags', async (orig) => ({
  ...(await orig<typeof import('@/features/viewer/audio/tags')>()),
  readAudioHead: h.readHead,
  parseAudioTags: () => Promise.resolve({}),
}))

// The screen header's Sealed badge links to "How it works": a plain anchor stands in for the router's Link here.
vi.mock('@tanstack/react-router', async (orig) => {
  const { createElement } = await import('react')
  return {
    ...(await orig<typeof import('@tanstack/react-router')>()),
    Link: ({ to, children, ...rest }: { to: string; children?: React.ReactNode }) => createElement('a', { href: to, ...rest }, children),
  }
})

// p-queue checks Node's EventTarget, which the jsdom test window replaces; in a browser it is fine.
vi.mock('p-queue', () => ({
  default: class {
    add<T>(fn: () => Promise<T>) {
      return fn()
    }
  },
}))

import { MusicView } from './MusicView'
import { selectCurrentId, usePlayer } from './store'

beforeEach(() => {
  usePlayer.getState().stop()
  h.downloads.length = 0
})
afterEach(cleanup)

describe('Music view', () => {
  it('shows every track in one list, with how many and how long, and no folder card', () => {
    render(<MusicView />)
    expect(screen.getByRole('heading', { name: 'Music' })).toBeTruthy()
    expect(screen.getByText('3 tracks · 13 min')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Playlists' })).toBeNull()
    expect(screen.queryByText('Piano')).toBeNull()
  })

  it('lists the tracks with their lengths and plays one when asked', async () => {
    render(<MusicView />)
    const table = screen.getByRole('table', { name: 'Tracks' })
    expect(within(table).getAllByRole('row')).toHaveLength(4) // header + 3
    expect(within(table).getByText('5:20')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Play Gymnopédie No.1' }))
    expect(selectCurrentId(usePlayer.getState())).toBe(tracks[1]!.id)
    expect(usePlayer.getState().queue.items).toHaveLength(3)
  })

  it('finds a track by its words, and Play then plays what was found', async () => {
    render(<MusicView />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Find a track' }), 'noct')
    const table = screen.getByRole('table', { name: 'Tracks' })
    expect(within(table).getAllByRole('row')).toHaveLength(2) // header + 1
    expect(screen.getByText('1 of 3')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(selectCurrentId(usePlayer.getState())).toBe(tracks[2]!.id)
    expect(usePlayer.getState().queue.items).toHaveLength(1)
  })

  it('Play starts from the top and Shuffle plays in random order from the first track', async () => {
    render(<MusicView />)
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(selectCurrentId(usePlayer.getState())).toBe(tracks[0]!.id)
    expect(usePlayer.getState().queue.shuffle).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Shuffle' }))
    expect(usePlayer.getState().queue.shuffle).toBe(true)
    expect(selectCurrentId(usePlayer.getState())).toBe(tracks[0]!.id)
  })

  it('"Add to queue" is in each track\'s menu', async () => {
    render(<MusicView />)
    await userEvent.click(screen.getByRole('button', { name: 'More for Nocturne Op.9 No.2' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Add to queue' }))
    expect(usePlayer.getState().queue.items).toEqual([tracks[2]!.id])
  })

  it('marks the track that is playing', async () => {
    render(<MusicView />)
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
    const row = screen.getByRole('button', { name: /Pause Clair de lune/ }).closest('[role="row"]')!
    expect(row.getAttribute('aria-current')).toBe('true')
  })
})
