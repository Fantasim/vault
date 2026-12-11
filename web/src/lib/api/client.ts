import type { ApiErrorBody } from './types'

/** An error from the server (or from the network, `status` 0, `code` "network"). Codes are stable strings. */
export class ApiError extends Error {
  readonly code: string
  readonly status: number
  /** Seconds to wait (429 slow_down) */
  readonly retryAfter?: number
  readonly body?: ApiErrorBody

  constructor(status: number, code: string, message: string, opts: { retryAfter?: number; body?: ApiErrorBody } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAfter = opts.retryAfter
    this.body = opts.body
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
let customFetch = false
let fetchImpl: FetchLike = (input, init) => globalThis.fetch(input, init)

/** Tests swap the fetch function; pass null to restore the real one. */
export function setFetch(f: FetchLike | null): void {
  customFetch = f !== null
  fetchImpl = f ?? ((input, init) => globalThis.fetch(input, init))
}

/** Called when any request answers 401 outside the sign-in calls (the session ended). */
let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn
}

export interface RequestOptions {
  body?: unknown
  /** Raw body (an encrypted chunk), sent as octet-stream */
  raw?: BodyInit
  headers?: Record<string, string>
  signal?: AbortSignal
  /** How to read a successful body */
  as?: 'json' | 'bytes' | 'none'
  /** This call is allowed to answer 401 (login, state) without ending the session */
  auth?: boolean
}

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { ...opts.headers }
  if (method !== 'GET' && method !== 'HEAD') headers['X-Vault'] = '1'
  let body: BodyInit | undefined
  if (opts.raw !== undefined) {
    headers['Content-Type'] = 'application/octet-stream'
    body = opts.raw
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }

  let res: Response
  try {
    res = await fetchImpl(path, { method, headers, body, signal: opts.signal, credentials: 'same-origin' })
  } catch (e) {
    if (opts.signal?.aborted) throw e
    throw new ApiError(0, 'network', "Couldn't reach Vault. Try again.")
  }

  if (!res.ok) {
    let parsed: ApiErrorBody | undefined
    try {
      parsed = (await res.json()) as ApiErrorBody
    } catch {
      parsed = undefined
    }
    const header = Number(res.headers.get('Retry-After'))
    const retryAfter = parsed?.retry_after ?? (Number.isFinite(header) && header > 0 ? header : undefined)
    const code = parsed?.error ?? (res.status === 401 ? 'unauthorized' : res.status >= 500 ? 'server' : 'error')
    if (res.status === 401 && !opts.auth && code === 'unauthorized') onUnauthorized?.()
    throw new ApiError(res.status, code, parsed?.message ?? code, { retryAfter, body: parsed })
  }

  if (opts.as === 'bytes') return (await res.arrayBuffer()) as T
  if (opts.as === 'none' || res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const get = <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, opts)
export const post = <T = void>(path: string, body?: unknown, opts?: RequestOptions) =>
  request<T>('POST', path, { ...opts, body })
export const patch = <T = void>(path: string, body?: unknown, opts?: RequestOptions) =>
  request<T>('PATCH', path, { ...opts, body })
export const put = <T = void>(path: string, opts?: RequestOptions) => request<T>('PUT', path, opts)
export const del = <T = void>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, opts)

export interface PutRawOptions {
  signal?: AbortSignal
  /** Called with the bytes of the body the network has taken so far (real progress, not only "a piece finished") */
  onProgress?: (sent: number, total: number) => void
  /** The request is given up (as a retryable "timeout" error) when it takes longer than this */
  timeoutMs?: number
}

/**
 * Sends one raw body (an encrypted piece: a flat array, or a Blob that joins its parts without a copy in the page).
 * In a browser it uses XMLHttpRequest, the only way to see how much of a large body has left the machine (fetch cannot), so the adding panel moves while a piece is on its way even on a
 * slow line. Tests that swap fetch keep using fetch. Both give up with code "timeout" after `timeoutMs`.
 */
export async function putRaw(path: string, body: Uint8Array<ArrayBuffer> | Blob, opts: PutRawOptions = {}): Promise<void> {
  const length = body instanceof Blob ? body.size : body.length
  const timeoutMs = opts.timeoutMs ?? 120_000
  if (customFetch || typeof XMLHttpRequest === 'undefined') {
    const timer = new AbortController()
    const t = setTimeout(() => timer.abort(), timeoutMs)
    const onAbort = () => timer.abort()
    opts.signal?.addEventListener('abort', onAbort)
    try {
      await request<void>('PUT', path, { raw: body, as: 'none', signal: timer.signal })
      opts.onProgress?.(length, length)
    } catch (e) {
      if (opts.signal?.aborted) throw e
      if (timer.signal.aborted) throw new ApiError(0, 'timeout', 'The connection is very slow.')
      throw e
    } finally {
      clearTimeout(t)
      opts.signal?.removeEventListener('abort', onAbort)
    }
    return
  }
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', path)
    xhr.withCredentials = false
    xhr.setRequestHeader('X-Vault', '1')
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.timeout = timeoutMs
    const onAbort = () => xhr.abort()
    const cleanup = () => opts.signal?.removeEventListener('abort', onAbort)
    if (opts.signal?.aborted) return reject(opts.signal.reason ?? new DOMException('Aborted', 'AbortError'))
    opts.signal?.addEventListener('abort', onAbort)
    xhr.upload.onprogress = (e) => opts.onProgress?.(e.loaded, e.lengthComputable ? e.total : length)
    xhr.onload = () => {
      cleanup()
      if (xhr.status >= 200 && xhr.status < 300) {
        opts.onProgress?.(length, length)
        return resolve()
      }
      let parsed: ApiErrorBody | undefined
      try {
        parsed = JSON.parse(xhr.responseText) as ApiErrorBody
      } catch {
        parsed = undefined
      }
      const header = Number(xhr.getResponseHeader('Retry-After'))
      const retryAfter = parsed?.retry_after ?? (Number.isFinite(header) && header > 0 ? header : undefined)
      const code = parsed?.error ?? (xhr.status === 401 ? 'unauthorized' : xhr.status >= 500 ? 'server' : 'error')
      if (xhr.status === 401 && code === 'unauthorized') onUnauthorized?.()
      reject(new ApiError(xhr.status, code, parsed?.message ?? code, { retryAfter, body: parsed }))
    }
    xhr.onerror = () => {
      cleanup()
      reject(new ApiError(0, 'network', "Couldn't reach Vault. Try again."))
    }
    xhr.ontimeout = () => {
      cleanup()
      reject(new ApiError(0, 'timeout', 'The connection is very slow.'))
    }
    xhr.onabort = () => {
      cleanup()
      reject(opts.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    xhr.send(body)
  })
}
