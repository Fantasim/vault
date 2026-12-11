import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { setFetch } from '@/lib/api'
import { queryClient } from './query'

export interface Call {
  method: string
  url: string
  body: unknown
  headers: Record<string, string>
}

export type Reply = Response | { status?: number; body?: unknown; headers?: Record<string, string> } | undefined

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

/** Replaces fetch for the api client. `handler` answers by method and URL; every call is recorded. */
export function mockFetch(handler: (c: Call) => Reply | Promise<Reply>): Call[] {
  const calls: Call[] = []
  setFetch(async (url, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    let body: unknown
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body)
      } catch {
        body = init.body
      }
    } else body = init?.body
    const call: Call = { method: init?.method ?? 'GET', url, body, headers }
    calls.push(call)
    const r = await handler(call)
    if (r instanceof Response) return r
    if (!r) return json({ error: 'not_found' }, 404)
    return json(r.body ?? null, r.status ?? 200, r.headers)
  })
  return calls
}

export function renderApp(ui: ReactElement) {
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

import type { Me } from '@/lib/api'

export function meFixture(over: Partial<Me> & { admin?: boolean; username?: string } = {}): Me {
  const { admin = false, username = 'marie', ...rest } = over
  return {
    user: { id: 1, username, admin, created_at: 1_700_000_000_000 },
    wrap_master: 'WRAP',
    kdf: { salt: 'c2FsdHNhbHRzYWx0', iter: 600000 },
    disabled: false,
    quota: 500 * 1e9,
    used: 312 * 1e9,
    bin: 88 * 1e6,
    session_id: 's1',
    ...rest,
  }
}
