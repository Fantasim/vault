// A tiny in-memory stand-in for the member's share routes (PROTOCOL 6.6), for tests: it keeps what the browser sends
// and answers like the server, so the real crypto and the real model run end to end. Wrap it around another handler.
import type { CreateShareBody, Share, ShareRowBody, UpdateShareBody } from '@/lib/api'

export interface StoredShare extends Share {
  auth: string
  rows: Map<string, ShareRowBody>
}

export interface FakeShares {
  shares: Map<string, StoredShare>
  calls: { method: string; path: string; body: unknown }[]
  /** The next n share calls answer 503 */
  failNext: number
  /** Answers a share call, or null for anything else */
  handle(path: string, init?: RequestInit): Promise<Response> | null
}

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function out(s: StoredShare): Share {
  const { auth: _a, rows, ...rest } = s
  return { ...rest, files: rest.stopped_at ? rest.files : rows.size }
}

export function fakeShares(now = () => Date.now()): FakeShares {
  const f: FakeShares = {
    shares: new Map(),
    calls: [],
    failNext: 0,
    handle(path, init) {
      if (!path.startsWith('/api/shares')) return null
      const method = init?.method ?? 'GET'
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined
      f.calls.push({ method, path, body })
      if (f.failNext > 0) {
        f.failNext--
        return Promise.resolve(json({ error: 'server' }, 503))
      }
      const m = /^\/api\/shares(?:\/([^/]+))?(\/items)?$/.exec(path)
      const id = m?.[1] ? decodeURIComponent(m[1]) : undefined
      if (!id && method === 'POST') {
        const b = body as CreateShareBody
        if (f.shares.has(b.id)) return Promise.resolve(json({ error: 'exists' }, 409))
        const s: StoredShare = {
          id: b.id,
          kind: b.kind,
          root: b.root,
          title: b.title,
          owner_wrap: b.owner_wrap,
          has_password: !!b.salt,
          ...(b.salt ? { salt: b.salt } : {}),
          created_at: now(),
          ...(b.expires_at ? { expires_at: b.expires_at } : {}),
          files: 0,
          opens: 0,
          sent: 0,
          auth: b.auth,
          rows: new Map(b.items.map((r) => [r.file, r])),
        }
        f.shares.set(s.id, s)
        return Promise.resolve(json(out(s), 201))
      }
      if (!id) return Promise.resolve(json([...f.shares.values()].reverse().map(out)))
      const s = f.shares.get(id)
      if (!s) return Promise.resolve(json({ error: 'not_found' }, 404))
      if (m?.[2] && method === 'PUT') {
        if (s.stopped_at || (s.expires_at !== undefined && s.expires_at <= now())) return Promise.resolve(json({ error: 'ended' }, 409))
        const b = body as UpdateShareBody
        for (const r of b.add) s.rows.set(r.file, r)
        for (const r of b.remove) s.rows.delete(r)
        if (b.title) s.title = b.title
        return Promise.resolve(json(null, 204))
      }
      if (method === 'DELETE') {
        if (!s.stopped_at) {
          s.stopped_at = now()
          s.files = s.rows.size
          s.rows.clear()
        }
        return Promise.resolve(json(null, 204))
      }
      return Promise.resolve(json({ ...out(s), items: [...s.rows.keys()], opens_list: [] }))
    },
  }
  return f
}
