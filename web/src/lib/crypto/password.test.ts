// @vitest-environment node
import { beforeAll, describe, expect, test } from 'vitest'
import { evaluatePassword, isPasswordCheckReady, levelForGuesses, preparePasswordCheck } from './password'

describe('password policy', () => {
  test('before the dictionaries load the answer is conservative and never ok', async () => {
    // Runs first in this file, so nothing has loaded yet.
    expect(isPasswordCheckReady()).toBe(false)
    const early = evaluatePassword('otter lantern pickle orbit fjord quartz')
    expect(early.ok).toBe(false)
    expect(early.level).toBeLessThanOrEqual(2)
    await preparePasswordCheck()
    expect(isPasswordCheckReady()).toBe(true)
  })

  describe('after loading', () => {
    beforeAll(() => preparePasswordCheck())

    test('level boundaries follow the guess counts', () => {
      expect(levelForGuesses(1)).toBe(0)
      expect(levelForGuesses(9.9e7)).toBe(0)
      expect(levelForGuesses(1e8)).toBe(1)
      expect(levelForGuesses(9.9e9)).toBe(1)
      expect(levelForGuesses(1e10)).toBe(2)
      expect(levelForGuesses(9.9e13)).toBe(2)
      expect(levelForGuesses(1e14)).toBe(3)
      expect(levelForGuesses(9.9e19)).toBe(3)
      expect(levelForGuesses(1e20)).toBe(4)
      expect(levelForGuesses(1e40)).toBe(4)
    })

    test('weak passwords are weak and tell what to do', () => {
      for (const pw of ['', 'password', '123456', 'qwerty', 'Summer2026', 'marie1985!']) {
        const r = evaluatePassword(pw)
        expect(r.ok, pw).toBe(false)
        expect(r.level, pw).toBeLessThanOrEqual(2)
        expect(r.tips.length, pw).toBeGreaterThan(0)
      }
      expect(evaluatePassword('password').label).toBe('Too weak')
    })

    test('several unusual words with spaces are Very strong and ok', () => {
      const r = evaluatePassword('otter lantern pickle orbit fjord quartz')
      expect(r.level).toBe(4)
      expect(r.label).toBe('Very strong')
      expect(r.ok).toBe(true)
      expect(r.guesses).toBeGreaterThanOrEqual(1e20)
      expect(r.length).toBe(39)
    })

    test('under 16 characters is never ok, even if rated high', () => {
      const r = evaluatePassword('xK9#mQ2$vL7!')
      expect(r.length).toBeLessThan(16)
      expect(r.ok).toBe(false)
      expect(r.tips.join(' ')).toMatch(/16 characters/)
    })

    test('repetition and keyboard walks are not strong however long', () => {
      expect(evaluatePassword('a'.repeat(30)).ok).toBe(false)
      expect(evaluatePassword('qwertyuiopasdfghjklzxcvbnm').ok).toBe(false)
      expect(evaluatePassword('passwordpasswordpassword').ok).toBe(false)
    })

    test('the chosen name counts as a guessable input', () => {
      const plain = evaluatePassword('marieleonardo2026marie')
      const withName = evaluatePassword('marieleonardo2026marie', ['marie', 'leonardo'])
      expect(withName.guesses).toBeLessThan(plain.guesses)
    })

    test('length counts characters, not UTF-16 units, after NFKC', () => {
      expect(evaluatePassword('\u{1F600}'.repeat(3)).length).toBe(3)
      expect(evaluatePassword('café').length).toBe(4)
    })

    test('very long input is accepted without freezing', () => {
      const t0 = Date.now()
      evaluatePassword('otter lantern pickle '.repeat(100))
      expect(Date.now() - t0).toBeLessThan(2000)
    })
  })
})
