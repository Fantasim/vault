import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError, qk, type Me } from '@/lib/api'
import { clearLocalData } from '@/lib/crypto'
import { isUnreachable, rememberMe, rememberUser, seedFromDevice, watchMe } from './offline'

const user = { id: 7, username: 'marie', admin: false, created_at: 1 }
const me: Me = { user, wrap_master: 'LOCKED', kdf: { salt: 'salt', iter: 600000 }, disabled: false, quota: 5e11, used: 3e11, bin: 0, session_id: 'sess' }

beforeEach(() => localStorage.clear())

describe('opening without the network', () => {
  it('has nothing to open from on a device that never signed in', () => {
    expect(seedFromDevice(new QueryClient())).toBe(false)
  })

  it('fills the state and the figures from what the device remembers, without any locked key material', () => {
    rememberUser(user)
    rememberMe(me)
    expect(localStorage.getItem('vault.lastMe')).not.toContain('LOCKED')
    expect(localStorage.getItem('vault.lastMe')).not.toContain('sess')
    const qc = new QueryClient()
    expect(seedFromDevice(qc)).toBe(true)
    expect(qc.getQueryData<{ user: typeof user }>(qk.state)?.user.username).toBe('marie')
    const m = qc.getQueryData<Me>(qk.me)!
    expect(m.quota).toBe(5e11)
    expect(m.wrap_master).toBe('')
  })

  it('keeps the remembered figures fresh when the server answers', () => {
    const qc = new QueryClient()
    const stop = watchMe(qc)
    qc.setQueryData(qk.me, { ...me, used: 4e11 })
    expect(JSON.parse(localStorage.getItem('vault.lastMe')!).used).toBe(4e11)
    stop()
  })

  it('forgets everything when the member signs out of the device', async () => {
    rememberUser(user)
    rememberMe(me)
    await clearLocalData()
    expect(localStorage.getItem('vault.lastUser')).toBeNull()
    expect(localStorage.getItem('vault.lastMe')).toBeNull()
  })

  it('only a server that is unreachable or broken counts, never a no the server meant', () => {
    expect(isUnreachable(new TypeError('Failed to fetch'))).toBe(true)
    expect(isUnreachable(new ApiError(0, 'network', ''))).toBe(true) // what the client makes of a failed fetch
    expect(isUnreachable(new ApiError(502, 'bad_gateway', ''))).toBe(true)
    expect(isUnreachable(new ApiError(401, 'unauthorized', ''))).toBe(false)
  })
})
