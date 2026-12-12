// Every number on screen stays true without a reload. After a change here (add, move, trash, restore, empty the bin...)
// the account figures are fetched again at once, and other tabs of the same member are told by a BroadcastChannel; other
// devices and the 12-hour bin job are caught by the focus, the 60 s tick and the index sync (library/store.ts).
import { queryClient } from '@/app/query'
import { qk, type Me, type Usage } from '@/lib/api'

const CHANNEL = 'vault-live'
let channel: BroadcastChannel | null = null
let onRemote: (() => void) | null = null

function open(): BroadcastChannel | null {
  if (channel) return channel
  if (typeof BroadcastChannel === 'undefined') return null
  channel = new BroadcastChannel(CHANNEL)
  channel.onmessage = () => {
    refreshAccount()
    onRemote?.()
  }
  return channel
}

/** Fetches "used", the bin figure and the space shown on every screen again. */
export function refreshAccount(): void {
  void queryClient.invalidateQueries({ queryKey: qk.me })
  void queryClient.invalidateQueries({ queryKey: qk.usage })
}

/**
 * A download was started or finished here: the lists of downloads are asked again at once and a few more times while
 * the browser starts it and the server writes it down, so the new line shows without waiting for the next tick.
 */
export function refreshDownloads(): void {
  const ask = () => void queryClient.invalidateQueries({ queryKey: qk.allDownloads })
  ask()
  for (const ms of [350, 1000, 2500, 6000, 15_000]) setTimeout(ask, ms)
}

/** Something changed here: refresh the figures and tell the member's other tabs. */
export function afterChange(): void {
  refreshAccount()
  try {
    open()?.postMessage({ at: Date.now() })
  } catch {
    // a closed channel: the other tabs catch up on focus
  }
}

/** Changes the figures already shown, for an effect that is known (the server's answer then confirms it). */
export function adjustAccount(delta: { used?: number; bin?: number; adding?: number }): void {
  const bump = <T extends { used: number; bin: number; adding?: number }>(x: T | undefined): T | undefined =>
    x && {
      ...x,
      used: Math.max(0, x.used + (delta.used ?? 0)),
      bin: Math.max(0, x.bin + (delta.bin ?? 0)),
      adding: Math.max(0, (x.adding ?? 0) + (delta.adding ?? 0)),
    }
  queryClient.setQueryData<Me>(qk.me, bump)
  queryClient.setQueryData<Usage>(qk.usage, bump)
}

/** Starts listening for the member's other tabs; `refetch` is what to run when one of them changed something. */
export function startLive(refetch: () => void): () => void {
  onRemote = refetch
  open()
  return () => {
    onRemote = null
    channel?.close()
    channel = null
  }
}

/** The admin page's numbers (members, storage, cache, invites). Call after every admin action. */
export function refreshAdmin(): void {
  void queryClient.invalidateQueries({ queryKey: qk.admin.all })
}
