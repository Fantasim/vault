import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { THEME_COLOR } from '@/lib/state/appearance'

interface Token {
  name: string
  value: Record<string, string>
}
interface Tokens {
  color: { tokens: Token[] }
  shadow: { tokens: Token[] }
}

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const tokens = JSON.parse(read('../../../docs/mockup/obsidian/tokens.json')) as Tokens
const css = read('./tokens.css')

/** The declarations of the first block that starts with `selector {`. */
function declarations(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`)
  expect(start, `${selector} block`).toBeGreaterThanOrEqual(0)
  const open = css.indexOf('{', start)
  const body = css.slice(open + 1, css.indexOf('}', open))
  const out = new Map<string, string>()
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim())
  return out
}

const all = [...tokens.color.tokens, ...tokens.shadow.tokens]
const norm = (v: string) => v.replace(/\s+/g, '')

describe('tokens.css follows docs/mockup/obsidian/tokens.json', () => {
  it.each([
    ['dark', ':root,\n[data-theme="dark"],\n.v-viewer'],
    ['light', '[data-theme="light"]'],
    ['light', ':root:not([data-theme])'],
  ])('has every %s value (%s)', (theme, selector) => {
    const got = declarations(selector)
    for (const t of all) expect(norm(got.get(t.name) ?? ''), `${t.name} in ${selector}`).toBe(norm(t.value[theme]!))
  })

  it('knows no token the design does not', () => {
    const names = new Set(all.map((t) => t.name))
    for (const name of declarations('[data-theme="light"]').keys()) expect(names.has(name), name).toBe(true)
  })

  it('has the page ground of each theme in THEME_COLOR (the browser bar)', () => {
    const bg = tokens.color.tokens.find((t) => t.name === 'bg')!
    expect(THEME_COLOR.dark).toBe(bg.value.dark)
    expect(THEME_COLOR.light).toBe(bg.value.light)
  })

  it('shows every colour to Tailwind', () => {
    const theme = read('./theme.css')
    for (const t of tokens.color.tokens) expect(theme, t.name).toContain(`--color-${t.name}: var(--${t.name});`)
  })
})
