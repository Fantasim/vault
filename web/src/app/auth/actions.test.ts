import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as crypto from '@/lib/crypto'
import { useSession } from '@/lib/state'
import { queryClient } from '@/app/query'
import { json, meFixture, mockFetch } from '@/app/test-utils'
import { sessionEnded, signIn, signOut } from './actions'

vi.mock('@/lib/crypto', async () => (await import('@/app/crypto-mock')).cryptoMockFactory())

const KEYS = { metaKey: 'm', fpKey: 'f' } as never

function server() {
  mockFetch((c) => {
    if (c.url.startsWith('/api/kdf')) return json({ salt: 'c2FsdHNhbHRzYWx0', iter: 600000 })
    if (c.url === '/api/login') return json(meFixture())
    if (c.url === '/api/logout') return { status: 204 }
    return json({ user: null, version: 't', first: false })
  })
}

beforeEach(() => {
  vi.mocked(crypto.clearLocalData).mockReset().mockResolvedValue(undefined)
  vi.mocked(crypto.saveKeys).mockClear()
  vi.mocked(crypto.storedKeyOwners).mockReset().mockResolvedValue([])
  queryClient.clear()
  useSession.setState({ keys: KEYS, keysChecked: true, invite: null, signedOut: false, expired: false })
})

describe('what this device keeps when a session ends', () => {
  it('an ended session wipes the keys and the cached data, and shows the sign-in notice', async () => {
    server()
    queryClient.setQueryData(['files'], [1, 2, 3])
    await sessionEnded()
    expect(crypto.clearLocalData).toHaveBeenCalledTimes(1)
    expect(useSession.getState().keys).toBeNull()
    expect(useSession.getState().expired).toBe(true)
    expect(queryClient.getQueryData(['files'])).toBeUndefined()
  })

  it('signing out always resets the screens, even when the device storage refuses to clear', async () => {
    server()
    vi.mocked(crypto.clearLocalData).mockRejectedValue(new Error('storage is broken'))
    const noise = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(signOut()).resolves.toBeUndefined()
    expect(useSession.getState().keys).toBeNull()
    expect(useSession.getState().signedOut).toBe(true)
    noise.mockRestore()
  })

  it('signing out works with no network too', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    await signOut()
    expect(crypto.clearLocalData).toHaveBeenCalledTimes(1)
    expect(useSession.getState().keys).toBeNull()
  })

  it('another member signing in on this device starts from a clean device, before the new keys are saved', async () => {
    server()
    vi.mocked(crypto.storedKeyOwners).mockResolvedValue(['7']) // somebody else (member 7) was here; the new one is 1
    await signIn({ username: 'marie', password: 'x' })
    const wiped = vi.mocked(crypto.clearLocalData).mock.invocationCallOrder[0]!
    const saved = vi.mocked(crypto.saveKeys).mock.invocationCallOrder[0]!
    expect(wiped).toBeLessThan(saved)
    expect(crypto.saveKeys).toHaveBeenCalledWith('1', expect.anything())
    expect(useSession.getState().keys).not.toBeNull() // the new member's keys are in place afterwards
  })

  it('the same member signing in again keeps the device as it is', async () => {
    server()
    vi.mocked(crypto.storedKeyOwners).mockResolvedValue(['1'])
    await signIn({ username: 'marie', password: 'x' })
    expect(crypto.clearLocalData).not.toHaveBeenCalled()
  })
})
