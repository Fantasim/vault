import { describe, expect, test } from 'vitest'
import { buildIndex } from './derive'
import type { LibFile, LibFolder } from './types'

const folder = (id: string, name: string): LibFolder => ({ id, parent: '', name, rev: 1 })
const song = (id: string, name: string, folderId: string): LibFile => ({
  id, folder: folderId, name, ext: 'mp3', kind: 'music', type: 'audio/mpeg', size: 1, sizeCt: 29, chunks: 1, created: 1, thumb: false, keyWrap: 'k',
})

describe('music playlists', () => {
  test('every folder with songs is a playlist, and loose songs at the top level make one called "My files"', () => {
    const folders = new Map([['p', folder('p', 'Piano')]])
    const files = new Map([
      ['a', song('a', 'Clair de lune.mp3', 'p')],
      ['b', song('b', 'Loose song.mp3', '')],
    ])
    const { music } = buildIndex(folders, files)
    expect(music.map((m) => m.folder.name)).toEqual(['My files', 'Piano'])
    expect(music[0]!.tracks.map((t) => t.name)).toEqual(['Loose song.mp3'])
    // the stand-in can never be mistaken for a real folder
    expect(music[0]!.folder.id).not.toBe('')
    expect(folders.has(music[0]!.folder.id)).toBe(false)
  })
})
