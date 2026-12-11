import DOMPurify from 'dompurify'
import MarkdownIt from 'markdown-it'

// Markdown is shown formatted but never trusted: raw HTML in the file is off, links are plain links that open in a
// new tab without referrer, pictures are never fetched (no request leaves the page because of a file), and the result
// goes through DOMPurify with a short allow-list as the second lock.

export type RenderedMarkdown = { html: string; blockedImages: number }

const NOTE_REMOTE = 'Pictures from the internet are not loaded'
const NOTE_LOCAL = 'Picture not shown'

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function makeParser(): { md: InstanceType<typeof MarkdownIt>; stats: { blocked: number } } {
  const stats = { blocked: 0 }
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false })

  // Every image becomes a note: the page must not fetch anything because a file asked it to.
  md.renderer.rules.image = (tokens, idx) => {
    const t = tokens[idx]!
    const src = String(t.attrGet('src') ?? '')
    const alt = (t.content || '').trim()
    stats.blocked++
    const remote = /^(https?:)?\/\//i.test(src)
    const note = remote ? NOTE_REMOTE : NOTE_LOCAL
    return `<span class="md-picture">${escapeHtml(alt ? `${alt}: ${note}` : note)}</span>`
  }

  // Links open elsewhere, without telling the other site where they came from.
  const defaultLink = md.renderer.rules.link_open
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const t = tokens[idx]!
    t.attrSet('target', '_blank')
    t.attrSet('rel', 'noopener noreferrer nofollow')
    return defaultLink ? defaultLink(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
  }

  // Task lists: "- [ ] item" and "- [x] item" become disabled checkboxes.
  md.core.ruler.after('inline', 'vault-task-list', (state) => {
    const toks = state.tokens
    for (let i = 2; i < toks.length; i++) {
      const inline = toks[i]!
      if (inline.type !== 'inline' || toks[i - 1]?.type !== 'paragraph_open' || toks[i - 2]?.type !== 'list_item_open') continue
      const first = inline.children?.[0]
      const m = first && first.type === 'text' ? /^\[([ xX])\]\s+/.exec(first.content) : null
      if (!first || !m) continue
      first.content = first.content.slice(m[0].length)
      const box = new state.Token('html_inline', '', 0)
      const checked = m[1] !== ' '
      box.content = `<input type="checkbox" disabled${checked ? ' checked' : ''}> `
      inline.children!.unshift(box)
      toks[i - 2]!.attrJoin('class', 'md-task')
    }
  })
  return { md, stats }
}

const PURIFY = {
  ALLOWED_TAGS: [
    'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'b', 'i', 'del', 's', 'code', 'pre', 'blockquote',
    'ul', 'ol', 'li', 'a', 'span', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'input', 'sup', 'sub',
  ],
  ALLOWED_ATTR: ['href', 'title', 'target', 'rel', 'class', 'type', 'disabled', 'checked', 'start', 'align'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  FORBID_ATTR: ['style', 'src', 'srcset', 'onerror', 'onload'],
  FORBID_TAGS: ['img', 'picture', 'source', 'video', 'audio', 'iframe', 'object', 'embed', 'script', 'style', 'form', 'svg', 'math', 'link', 'meta', 'base'],
} as const

export function renderMarkdown(source: string): RenderedMarkdown {
  const { md, stats } = makeParser()
  const raw = md.render(source)
  const html = DOMPurify.sanitize(raw, { ...PURIFY, ALLOWED_TAGS: [...PURIFY.ALLOWED_TAGS], ALLOWED_ATTR: [...PURIFY.ALLOWED_ATTR], FORBID_ATTR: [...PURIFY.FORBID_ATTR], FORBID_TAGS: [...PURIFY.FORBID_TAGS] })
  // An <input> is only ever our own disabled checkbox.
  const clean = html.replace(/<input\b(?![^>]*\btype="checkbox")[^>]*>/g, '')
  return { html: clean, blockedImages: stats.blocked }
}
