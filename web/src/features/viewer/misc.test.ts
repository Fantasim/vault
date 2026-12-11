import { describe, expect, it } from 'vitest'
import { problemForStatus, PROBLEM_TEXT } from './errors'
import { parseJson } from './JsonViewer'
import { decodeText, lineCount } from './text'
import { titleFromName } from './audio/tags'

describe('what a failed read means', () => {
  it('maps the file reader statuses to plain problems', () => {
    expect(problemForStatus(422)).toBe('damaged')
    expect(problemForStatus(502)).toBe('unreachable')
    expect(problemForStatus(503)).toBe('unreachable')
    expect(problemForStatus(404)).toBe('expired')
    expect(problemForStatus(401)).toBe('signin')
    expect(problemForStatus(418)).toBe('other')
  })
  it('words them as agreed, with no jargon', () => {
    expect(PROBLEM_TEXT.damaged.title).toBe('This file failed its check')
    expect(PROBLEM_TEXT.damaged.body).toBe('Part of it was changed or damaged. Download it to try anyway, or ask Louis.')
    expect(PROBLEM_TEXT.unreachable.title).toBe("Couldn't reach where your files are kept")
    expect(PROBLEM_TEXT.unreachable.body).toBe('Check your connection and try again. Nothing was lost.')
    expect(PROBLEM_TEXT.unreachable.retry).toBe(true)
  })
})

describe('text decoding', () => {
  it('reads UTF-8, removing a BOM', () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toBe('hi')
    expect(decodeText(new TextEncoder().encode('Léa, çà'))).toBe('Léa, çà')
  })
  it('falls back to Windows-1252 for old files, and reads UTF-16', () => {
    expect(decodeText(new Uint8Array([0x4c, 0xe9, 0x61]))).toBe('Léa')
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]))).toBe('hi')
  })
  it('counts lines like an editor', () => {
    expect(lineCount('')).toBe(1)
    expect(lineCount('a')).toBe(1)
    expect(lineCount('a\nb')).toBe(2)
    expect(lineCount('a\nb\n')).toBe(2)
  })
})

describe('JSON and JSON Lines', () => {
  it('parses JSON and says why it cannot', () => {
    const ok = parseJson('{"a":[1,2]}', 'json')
    expect(ok).toMatchObject({ ok: true, lines: false })
    const bad = parseJson('{"a":', 'json')
    expect(bad.ok).toBe(false)
  })
  it('reads one value per line for .jsonl and names the broken line', () => {
    expect(parseJson('{"a":1}\n\n{"a":2}\n', 'jsonl')).toMatchObject({ ok: true, lines: true, value: [{ a: 1 }, { a: 2 }] })
    const bad = parseJson('{"a":1}\nnot json\n', 'ndjson')
    expect(bad).toEqual({ ok: false, message: 'Line 2 is not valid JSON.' })
  })
  it('a lone null is a value, not a crash', () => {
    expect(parseJson('null', 'json')).toMatchObject({ ok: true, value: null })
  })
})

describe('track titles', () => {
  it('uses the file name when there is no tag', () => {
    expect(titleFromName('Clair de lune.flac')).toBe('Clair de lune')
    expect(titleFromName('03 - Gymnopédie No.1.flac')).toBe('Gymnopédie No.1')
    expect(titleFromName('road_trip_mix.mp3')).toBe('road trip mix')
  })
})
