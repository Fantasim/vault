// @vitest-environment node
import { describe, expect, test } from 'vitest'
import { b64u } from './b64u'

describe('b64u', () => {
  test('matches Node base64url for every length up to 40', () => {
    for (let n = 0; n <= 40; n++) {
      const bytes = new Uint8Array(n).map((_, i) => (i * 37 + n) % 256)
      const expected = Buffer.from(bytes).toString('base64url')
      expect(b64u.encode(bytes)).toBe(expected)
      expect([...b64u.decode(expected)]).toEqual([...bytes])
    }
  })

  test('uses - and _ and no padding', () => {
    const s = b64u.encode(new Uint8Array([0xfb, 0xff, 0xfe]))
    expect(s).toBe('-__-')
    expect(b64u.encode(new Uint8Array([1]))).toBe('AQ')
  })

  test('rejects characters outside the alphabet and impossible lengths', () => {
    expect(() => b64u.decode('ab+/')).toThrow()
    expect(() => b64u.decode('ab=')).toThrow()
    expect(() => b64u.decode('abcde')).toThrow()
    expect(() => b64u.decode('é')).toThrow()
  })

  test('random round trip', () => {
    for (let k = 0; k < 50; k++) {
      const bytes = crypto.getRandomValues(new Uint8Array(1 + Math.floor(Math.random() * 300)))
      expect([...b64u.decode(b64u.encode(bytes))]).toEqual([...bytes])
    }
  })
})
