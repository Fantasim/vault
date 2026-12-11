// Working with the network off. When the server cannot be reached and this device still has the member's keys, the
// app opens from what the device remembers (who it is, and the space figures) and the library from its local copy,
// instead of stopping at "Couldn't reach Vault". Nothing secret is kept here: no keys, no wrapped keys, no tokens.
import type { QueryClient } from '@tanstack/react-query'
import { ApiError, qk, type Me, type StateResponse, type UserBrief } from '@/lib/api'
import { onClearLocalData } from '@/lib/crypto'

const USER = 'vault.lastUser'
const ME = 'vault.lastMe'

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* private mode or full: offline start just will not be offered */
  }
}

export function rememberUser(user: UserBrief): void {
  write(USER, user)
}

export function rememberMe(me: Me): void {
  // Only what the screens need to draw: the locked key material and the session id stay out.
  const { wrap_master: _w, kdf: _k, session_id: _s, ...rest } = me
  void _w
  void _k
  void _s
  write(ME, rest)
}

// Signing out of this device removes what the device remembered about the member.
onClearLocalData(() => {
  try {
    localStorage.removeItem(USER)
    localStorage.removeItem(ME)
  } catch {
    /* ignore */
  }
})

/** The server was unreachable (or broken): not a "no" the server meant (a 4xx), so the device may carry on alone. */
export function isUnreachable(err: unknown): boolean {
  if (err instanceof ApiError) return err.code === 'network' || err.status >= 500
  return true
}

/** Fills the app's state from what this device remembers. Returns false when it remembers nothing (never signed in here). */
export function seedFromDevice(queryClient: QueryClient): boolean {
  const user = read<UserBrief>(USER)
  const me = read<Omit<Me, 'wrap_master' | 'kdf' | 'session_id'>>(ME)
  if (!user) return false
  const state: StateResponse = { user, version: '', first: false }
  queryClient.setQueryData(qk.state, state)
  if (me) queryClient.setQueryData(qk.me, { ...me, wrap_master: '', kdf: { salt: '', iter: 0 }, session_id: '' } satisfies Me)
  return true
}

/** Keeps the remembered copy of `me` fresh whenever the server answers. Returns the unsubscribe function. */
export function watchMe(queryClient: QueryClient): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.queryKey[0] !== qk.me[0]) return
    const data = event.query.state.data as Me | undefined
    if (data && event.query.state.status === 'success' && data.wrap_master) rememberMe(data)
  })
}
