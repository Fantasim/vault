import { describe, expect, it } from 'vitest'
import { renderMarkdown } from './markdown'

describe('markdown is shown formatted but never trusted', () => {
  it('formats the usual things', () => {
    const { html } = renderMarkdown('# Title\n\nSome **bold** and `code`.\n\n- one\n- two\n')
    expect(html).toContain('<h1>Title</h1>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('<li>two</li>')
  })

  it('turns raw HTML into text, so a script never exists', () => {
    const { html } = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n<b onclick="x()">hi</b>')
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/<img/i)
    expect(html).not.toMatch(/<[^>]*(onerror|onclick)/i)
    expect(html).toContain('&lt;script&gt;')
  })

  it('drops javascript: and data: links but keeps the words', () => {
    const { html } = renderMarkdown('[bad](javascript:alert(1)) and [worse](data:text/html;base64,AAAA) and [ok](https://example.com)')
    // markdown-it does not even make links of them; DOMPurify would drop the address in any case
    expect(html).not.toMatch(/href="(javascript|data):/i)
    expect(html).not.toMatch(/<a [^>]*(javascript|data):/i)
    expect(html).toContain('bad')
    expect(html).toContain('href="https://example.com"')
  })

  it('opens links in a new tab without a referrer', () => {
    const { html } = renderMarkdown('[a](https://example.com)')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer nofollow"')
  })

  it('never fetches pictures: they become a note', () => {
    const r = renderMarkdown('![sunset](https://evil.example/pixel.png)\n\n![local](pics/a.png)\n\n![x](//evil.example/a.gif)')
    expect(r.html).not.toMatch(/<img/i)
    expect(r.html).not.toContain('evil.example/pixel')
    expect(r.html).toContain('sunset: Pictures from the internet are not loaded')
    expect(r.html).toContain('local: Picture not shown')
    expect(r.blockedImages).toBe(3)
  })

  it('keeps task lists as disabled checkboxes only', () => {
    const { html } = renderMarkdown('- [ ] passport\n- [x] tickets\n')
    expect(html.match(/<input type="checkbox" disabled/g)).toHaveLength(2)
    expect(html).toContain('checked')
    expect(html).not.toMatch(/<input(?![^>]*type="checkbox")/)
  })

  it('escapes HTML in an image description', () => {
    const { html } = renderMarkdown('![<script>x</script>](https://a.b/c.png)')
    expect(html).not.toMatch(/<script/i)
  })

  it('strips inline styles and forms', () => {
    const { html } = renderMarkdown('<form action="/x"><input name=a></form><p style="x">a</p>')
    expect(html).not.toMatch(/<(form|input)\b/i)
    expect(html).not.toMatch(/<[a-z][^>]*\sstyle=/i)
  })
})
