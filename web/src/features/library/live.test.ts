// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { queryClient } from '@/app/query'
import { qk, type Me, type Usage } from '@/lib/api'
import { adjustAccount, afterChange, refreshAccount, startLive } from './live'

vi.mock('@/components/ui/feedback', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

const me = (over: Partial<Me> = {}): Me =>
  ({ user: { id: 1, username: 'marie', admin: false, created_at: 0 }, wrap_master: '', kdf: { salt: '', iter: 600000 }, disabled: false, quota: 1000, used: 500, bin: 100, adding: 0, session_id: '1', ...over }) as Me
const usage = (over: Partial<Usage> = {}): Usage => ({ used: 500, quota: 1000, bin: 100, adding: 0, files: 3, folders: 1, ...over })

beforeEach(() => {
  queryClient.clear()
  queryClient.setQueryData(qk.me, me())
  queryClient.setQueryData(qk.usage, usage())
})
afterEach(() => queryClient.clear())

describe('the figures stay true', () => {
  test('emptying the bin frees its bytes at once; trashing frees nothing but grows the bin figure', () => {
    adjustAccount({ bin: 40 }) // trashing 40 bytes: used unchanged, bin up
    expect(queryClient.getQueryData<Me>(qk.me)).toMatchObject({ used: 500, bin: 140 })
    adjustAccount({ used: -140, bin: -140 }) // emptying the bin
    expect(queryClient.getQueryData<Me>(qk.me)).toMatchObject({ used: 360, bin: 0 })
    expect(queryClient.getQueryData<Usage>(qk.usage)).toMatchObject({ used: 360, bin: 0 })
  })

  test('the figures never go below zero', () => {
    adjustAccount({ used: -9999, bin: -9999 })
    expect(queryClient.getQueryData<Me>(qk.me)).toMatchObject({ used: 0, bin: 0 })
  })

  test('a change refreshes me and usage (they are marked stale)', () => {
    refreshAccount()
    expect(queryClient.getQueryState(qk.me)?.isInvalidated).toBe(true)
    expect(queryClient.getQueryState(qk.usage)?.isInvalidated).toBe(true)
  })

  test('another tab changing something refreshes this tab, and what this tab changes reaches the other tabs', async () => {
    const refetch = vi.fn()
    const stop = startLive(refetch)
    const other = new BroadcastChannel('vault-live') // "another tab"
    const heard = vi.fn()
    other.onmessage = heard
    other.postMessage({ at: 1 })
    await vi.waitFor(() => expect(refetch).toHaveBeenCalled(), { timeout: 2000 })
    expect(queryClient.getQueryState(qk.me)?.isInvalidated).toBe(true)
    afterChange()
    await vi.waitFor(() => expect(heard).toHaveBeenCalled(), { timeout: 2000 })
    other.close()
    stop()
  })
})
