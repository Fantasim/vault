import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, mockFetch } from '@/app/test-utils'
import { api } from './api'
import { ApiError, setFetch, setUnauthorizedHandler } from './client'
import { loginMessage, messageFor, messageForCode } from './errors'

afterEach(() => {
  setFetch(null)
  setUnauthorizedHandler(null)
})

describe('api client', () => {
  it('sends X-Vault on changes and JSON content type, not on reads', async () => {
    const calls = mockFetch(() => ({ body: {} }))
    await api.state()
    await api.logout()
    await api.move({ files: ['a'], folders: [], to: '' })
    expect(calls[0]!.headers['X-Vault']).toBeUndefined()
    expect(calls[1]!.headers['X-Vault']).toBe('1')
    expect(calls[2]!.headers['X-Vault']).toBe('1')
    expect(calls[2]!.headers['Content-Type']).toBe('application/json')
    expect(calls[2]!.body).toEqual({ files: ['a'], folders: [], to: '' })
    expect(calls[2]!.url).toBe('/api/move')
  })

  it('maps error bodies to ApiError with the retry delay', async () => {
    mockFetch(() => ({ status: 429, body: { error: 'slow_down', retry_after: 120 } }))
    const err = await api.login('marie', 'x').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.code).toBe('slow_down')
    expect(err.status).toBe(429)
    expect(err.retryAfter).toBe(120)
  })

  it('reads Retry-After from the header when the body has none', async () => {
    mockFetch(() => ({ status: 429, body: { error: 'slow_down' }, headers: { 'Retry-After': '30' } }))
    const err = await api.join('CODE').catch((e) => e)
    expect(err.retryAfter).toBe(30)
  })

  it('turns a network failure into "Couldn\'t reach Vault"', async () => {
    setFetch(async () => {
      throw new TypeError('failed')
    })
    const err = await api.me().catch((e) => e)
    expect(err.code).toBe('network')
    expect(messageFor(err)).toBe("Couldn't reach Vault. Try again.")
  })

  it('calls the unauthorized handler on a 401 from a normal call, not from sign-in', async () => {
    const handler = vi.fn()
    setUnauthorizedHandler(handler)
    mockFetch(() => ({ status: 401, body: { error: 'unauthorized' } }))
    await api.usage().catch(() => {})
    expect(handler).toHaveBeenCalledTimes(1)
    await api.login('a', 'b').catch(() => {})
    await api.state().catch(() => {})
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('reads chunks as bytes and marks downloads with the intent headers', async () => {
    const calls = mockFetch(
      () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'application/octet-stream' } }),
    )
    const open = await api.chunk('f1', 0)
    expect(new Uint8Array(open)).toEqual(new Uint8Array([1, 2, 3]))
    await api.chunk('f1', 1, { download: true, via: 'folder' })
    expect(calls[0]!.headers['X-Vault-Intent']).toBeUndefined()
    expect(calls[1]!.headers['X-Vault-Intent']).toBe('download')
    expect(calls[1]!.headers['X-Vault-Via']).toBe('folder')
    expect(calls[1]!.url).toBe('/api/files/f1/chunks/1')
  })

  it('sends raw chunks as octet-stream and returns nothing for 204', async () => {
    const calls = mockFetch(() => json(null, 204))
    const out = await api.putChunk('u1', 3, new Uint8Array([9]))
    expect(out).toBeUndefined()
    expect(calls[0]!.method).toBe('PUT')
    expect(calls[0]!.headers['Content-Type']).toBe('application/octet-stream')
    expect(calls[0]!.url).toBe('/api/uploads/u1/chunks/3')
  })

  it('encodes ids and the admin paths', async () => {
    const calls = mockFetch(() => ({ body: {} }))
    await api.kdf('a b')
    await api.index(7)
    await api.admin.cancelInvite('K3P9')
    await api.admin.setCache({ limit: 1 })
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /api/kdf?username=a%20b',
      'GET /api/index?since=7',
      'DELETE /api/admin/invites/K3P9',
      'POST /api/admin/cache',
    ])
  })
})

describe('plain-words errors', () => {
  it('has words for every protocol code', () => {
    for (const code of [
      'bad_login',
      'bad_invite',
      'name_taken',
      'quota_full',
      'service_full',
      'too_big',
      'account_disabled',
      'duplicate',
      'quota_lower',
      'quota_small',
      'cache_too_big',
      'cache_too_small',
      'storage_down',
      'cycle',
    ])
      expect(messageForCode(code)).not.toBe(messageForCode('definitely-unknown'))
  })

  it('shows tries left only when the server says so', () => {
    const plain = new ApiError(401, 'bad_login', 'x')
    const counted = new ApiError(401, 'bad_login', 'x', { body: { error: 'bad_login', tries_left: 4 } })
    expect(loginMessage(plain)).toBe('Wrong name or password.')
    expect(loginMessage(counted)).toBe('Wrong name or password. 4 tries left before a pause.')
    const last = new ApiError(401, 'bad_login', 'x', { body: { error: 'bad_login', tries_left: 0 } })
    expect(loginMessage(last)).toContain('paused')
  })

  it('names the time a lock ends', () => {
    const err = new ApiError(429, 'slow_down', 'x', { retryAfter: 600 })
    expect(messageFor(err)).toMatch(/^Too many tries\. Try again at \d/)
  })
})
