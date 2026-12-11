// Password policy (PROTOCOL 2): at least 16 characters AND "Very strong" (zxcvbn-ts, at least 1e20 guesses).
// The dictionaries are large, so they load on first use (preparePasswordCheck). Until they are loaded the result is
// conservative: never `ok`, never above "Fair".

import type { ZxcvbnFactory } from '@zxcvbn-ts/core'

export type PasswordLevel = 0 | 1 | 2 | 3 | 4
export type PasswordLabel = 'Too weak' | 'Weak' | 'Fair' | 'Strong' | 'Very strong'
export type PasswordCheck = {
  level: PasswordLevel
  label: PasswordLabel
  guesses: number
  length: number
  ok: boolean
  tips: string[]
}

export const MIN_PASSWORD_LENGTH = 16
export const VERY_STRONG_GUESSES = 1e20
const LABELS: PasswordLabel[] = ['Too weak', 'Weak', 'Fair', 'Strong', 'Very strong']

let factory: ZxcvbnFactory | null = null
let loading: Promise<void> | null = null

/** Load the dictionaries (English and French). Call it early, e.g. when the sign-up form opens. */
export function preparePasswordCheck(): Promise<void> {
  loading ??= (async () => {
    const [core, common, en, fr] = await Promise.all([
      import('@zxcvbn-ts/core'),
      import('@zxcvbn-ts/language-common'),
      import('@zxcvbn-ts/language-en'),
      import('@zxcvbn-ts/language-fr'),
    ])
    factory = new core.ZxcvbnFactory({
      translations: en.translations,
      graphs: common.adjacencyGraphs,
      dictionary: { ...common.dictionary, ...en.dictionary, ...fr.dictionary },
    })
  })()
  return loading
}

export function isPasswordCheckReady(): boolean {
  return factory !== null
}

export function levelForGuesses(guesses: number): PasswordLevel {
  if (guesses < 1e8) return 0
  if (guesses < 1e10) return 1
  if (guesses < 1e14) return 2
  if (guesses < VERY_STRONG_GUESSES) return 3
  return 4
}

function tipsFor(pw: string, level: PasswordLevel, extra: string[]): string[] {
  const tips: string[] = []
  const length = [...pw.normalize('NFKC')].length
  if (length === 0) return ['Choose a password: 4 or 5 unusual words with spaces work well.']
  if (length < MIN_PASSWORD_LENGTH) tips.push(`Use at least ${MIN_PASSWORD_LENGTH} characters (you have ${length}).`)
  if (level < 4) tips.push('Add more words: 4 or 5 unusual words with spaces work well.')
  for (const e of extra) if (e && !tips.includes(e)) tips.push(e)
  return tips.slice(0, 3)
}

/**
 * Rates a password. `userInputs` (for instance the chosen name) makes guesses that use them count as easy.
 * Synchronous: until `preparePasswordCheck()` has finished the answer is conservative and `ok` is false.
 */
export function evaluatePassword(pw: string, userInputs: string[] = []): PasswordCheck {
  const normalized = pw.normalize('NFKC')
  const length = [...normalized].length
  if (!factory) {
    void preparePasswordCheck()
    const guesses = length === 0 ? 1 : Math.min(1e13, 10 ** (length * 0.7))
    const level = Math.min(2, levelForGuesses(guesses)) as PasswordLevel
    return { level, label: LABELS[level]!, guesses, length, ok: false, tips: tipsFor(pw, level, []) }
  }
  if (length === 0) return { level: 0, label: LABELS[0]!, guesses: 1, length: 0, ok: false, tips: tipsFor(pw, 0, []) }
  // zxcvbn-ts is slow and imprecise on very long input; 256 characters are far past the "Very strong" line.
  const result = factory.check(normalized.slice(0, 256), userInputs.filter(Boolean))
  const guesses = result.guesses
  const level = levelForGuesses(guesses)
  const extra = [result.feedback.warning, ...result.feedback.suggestions].filter((s): s is string => !!s)
  return {
    level,
    label: LABELS[level]!,
    guesses,
    length,
    ok: length >= MIN_PASSWORD_LENGTH && level === 4,
    tips: tipsFor(pw, level, extra),
  }
}
