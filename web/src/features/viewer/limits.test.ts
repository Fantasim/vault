import { describe, expect, it } from 'vitest'
import { makeFile, MB } from './fixtures'
import { SHOW_LIMIT, languageFor, tooLargeToShow, viewerType } from './limits'

describe('which viewer opens a file', () => {
  const cases: [string, string][] = [
    ['a.jpg', 'gallery'], ['a.heic', 'gallery'], ['a.svg', 'gallery'], ['a.mp4', 'gallery'], ['a.mov', 'gallery'],
    ['a.flac', 'audio'], ['a.m4a', 'audio'], ['a.pdf', 'pdf'], ['a.zip', 'zip'], ['a.7z', 'unsupported'],
    ['a.rar', 'unsupported'], ['a.md', 'markdown'], ['a.markdown', 'markdown'], ['a.txt', 'text'], ['a.log', 'text'],
    ['a.json', 'json'], ['a.jsonl', 'json'], ['a.ndjson', 'json'], ['a.csv', 'csv'], ['a.tsv', 'csv'],
    ['a.yaml', 'code'], ['a.toml', 'code'], ['a.xml', 'code'], ['a.env', 'code'], ['a.go', 'code'], ['a.py', 'code'],
    ['a.html', 'code'], ['a.docx', 'unsupported'], ['a.xlsx', 'unsupported'], ['a.exe', 'unsupported'], ['noext', 'unsupported'],
  ]
  it.each(cases)('%s opens as %s', (name, expected) => {
    expect(viewerType(makeFile({ name }))).toBe(expected)
  })
})

describe('the 50 MB rule', () => {
  it('shows text-like files and photos up to 50 MB, inclusive', () => {
    for (const name of ['a.csv', 'a.json', 'a.txt', 'a.md', 'a.go', 'a.yaml', 'a.jpg']) {
      expect(tooLargeToShow(makeFile({ name, size: SHOW_LIMIT }))).toBe(false)
      expect(tooLargeToShow(makeFile({ name, size: SHOW_LIMIT + 1 }))).toBe(true)
    }
  })
  it('a 1.2 GB CSV is download only', () => {
    expect(tooLargeToShow(makeFile({ name: 'Orders 2019-2026.csv', size: 1200 * MB }))).toBe(true)
  })
  it('has no limit for video, music, PDF and ZIP (they are read piece by piece)', () => {
    for (const name of ['a.mp4', 'a.flac', 'a.pdf', 'a.zip']) {
      expect(tooLargeToShow(makeFile({ name, size: 20_000 * MB }))).toBe(false)
    }
  })
  it('does not apply to kinds that are download only anyway', () => {
    expect(tooLargeToShow(makeFile({ name: 'a.docx', size: 200 * MB }))).toBe(false)
  })
})

describe('language choice', () => {
  it('follows the extension, and special names', () => {
    expect(languageFor('go', 'main.go')).toBe('go')
    expect(languageFor('ts', 'a.ts')).toBe('typescript')
    expect(languageFor('', 'Dockerfile')).toBe('dockerfile')
    expect(languageFor('', 'Makefile')).toBe('shell')
    expect(languageFor('weird', 'a.weird')).toBe('plain')
  })
})
