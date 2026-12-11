import { describe, expect, it } from 'vitest'
import { cleanName, nameProblem, wellFormed, zipSegment } from './names'

describe('names', () => {
  it('refuses separators, control characters and dot names', () => {
    for (const bad of ['a/b', 'a\\b', 'a\u0000b', 'tab\there', 'x\u007f', 'c1\u0085', '.', '..']) expect(nameProblem(bad), JSON.stringify(bad)).not.toBeNull()
    for (const ok of ['Budget.csv', '..hidden', 'Été 2026', 'a b', '日本語.txt', 'x (2).md']) expect(nameProblem(ok), ok).toBeNull()
  })

  it('cleans names that came from the device', () => {
    expect(cleanName('../../evil.sh')).toBe('.._.._evil.sh')
    expect(cleanName('a\\b/c')).toBe('a_b_c')
    expect(cleanName('..')).toBe('_')
    expect(cleanName('   ')).toBe('_')
    expect(cleanName('ok\u0007name')).toBe('ok_name')
  })

  it('repairs lone surrogates so encodeURIComponent cannot throw', () => {
    const broken = 'bad\uD800name\uDC00.txt'
    expect(() => encodeURIComponent(broken)).toThrow()
    expect(() => encodeURIComponent(wellFormed(broken))).not.toThrow()
    expect(wellFormed('fine 😀')).toBe('fine 😀')
    expect(cleanName(broken)).toBe('bad\uFFFDname\uFFFD.txt')
  })

  it('zip segments never climb or start from the root', () => {
    for (const s of ['../x', '/etc/passwd', 'C:\\x\\y', '..', '.']) {
      const seg = zipSegment(s)
      expect(seg).not.toContain('/')
      expect(seg).not.toContain('\\')
      expect(seg).not.toBe('..')
      expect(seg).not.toBe('.')
    }
  })
})
