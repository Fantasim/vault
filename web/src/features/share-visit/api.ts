// The four calls of a shared link (PROTOCOL 6.6), for someone who has no account: no cookie is sent (credentials
// "omit", even when this browser is signed in to Vault), nothing is cached, and nothing of the link's secret is ever in
// an address or a header (only the share's id, the proof and the grant).

import { ApiError } from '@/lib/api/client'
import type { ApiErrorBody, ShareInfo, ShareOpened } from '@/lib/api'

type Opts = RequestInit & { as?: 'json' | 'bytes' }

async function call<T>(path: string, o: Opts = {}): Promise<T> {
  const { as = 'json', ...init } = o
  let res: Response
  try {
    res = await fetch(path, { ...init, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
  } catch (e) {
    if (init.signal?.aborted) throw e
    throw new ApiError(0, 'network', "Couldn't reach Vault. Check your connection and try again.")
  }
  if (!res.ok) {
    let body: ApiErrorBody | undefined
    try {
      body = (await res.json()) as ApiErrorBody
    } catch {
      body = undefined
    }
    const header = Number(res.headers.get('Retry-After'))
    const retryAfter = body?.retry_after ?? (Number.isFinite(header) && header > 0 ? header : undefined)
    throw new ApiError(res.status, body?.error ?? (res.status >= 500 ? 'server' : 'error'), body?.message ?? 'error', { retryAfter, body })
  }
  return (as === 'bytes' ? await res.arrayBuffer() : await res.json()) as T
}

const base = (id: string) => `/api/s/${encodeURIComponent(id)}`

export const visitApi = {
  info: (id: string) => call<ShareInfo>(base(id)),
  open: (id: string, auth: string) =>
    call<ShareOpened>(`${base(id)}/open`, {
      method: 'POST',
      headers: { 'X-Vault': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth }),
    }),
  chunk: (id: string, file: string, i: number, grant: string, o: { download?: boolean; signal?: AbortSignal } = {}) =>
    call<ArrayBuffer>(`${base(id)}/files/${encodeURIComponent(file)}/chunks/${i}`, {
      as: 'bytes',
      signal: o.signal,
      headers: { 'X-Vault-Share': grant, ...(o.download ? { 'X-Vault-Intent': 'download' } : {}) },
    }),
  thumb: (id: string, file: string, grant: string, signal?: AbortSignal) =>
    call<ArrayBuffer>(`${base(id)}/files/${encodeURIComponent(file)}/thumb`, { as: 'bytes', signal, headers: { 'X-Vault-Share': grant } }),
}
