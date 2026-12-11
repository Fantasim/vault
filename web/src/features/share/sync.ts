// Keeps the member's shared folders up to date (PROTOCOL 4.6): after the index loads or changes, and when the app
// comes back online, each standing share is compared with the index and the missing or changed rows are sent, the ones
// that no longer belong removed. Off the main path: debounced, one tab at a time (a Web Lock), never from a hidden tab,
// and a failure is tried again later with a growing wait. It never blocks the member: nothing waits for it.

import { api, qk } from '@/lib/api'
import { queryClient } from '@/app/query'
import { onClearLocalData } from '@/lib/crypto'
import { useLibraryStore } from '@/features/library/store'
import { forgetSynced, standing, syncShare } from './model'

const DEBOUNCE_MS = 3000
const RETRY_FIRST_MS = 30_000
const RETRY_MAX_MS = 30 * 60_000
const LOCK = 'vault-share-sync'

let timer: ReturnType<typeof setTimeout> | null = null
let running = false
let again = false
let failures = 0
let started = false

onClearLocalData(() => forgetSynced())

function hidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

function online(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

/** Ask for a run in `ms` (the latest request wins). */
export function scheduleShareSync(ms = DEBOUNCE_MS): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void runShareSync()
  }, ms)
}

/** One pass over every standing share. Exposed for tests. */
export async function syncAll(): Promise<number> {
  const st = useLibraryStore.getState()
  if (st.status !== 'ready') return 0
  const rev = st.rev
  const shares = await api.shares()
  let changed = 0
  for (const s of shares) {
    if (!standing(s)) continue
    if (await syncShare(s, rev)) changed++
  }
  forgetSynced(new Set(shares.map((s) => s.id)))
  if (changed) void queryClient.invalidateQueries({ queryKey: qk.shares })
  return changed
}

async function runShareSync(): Promise<void> {
  if (hidden() || !online()) return // the visibility and online listeners ask again
  if (running) {
    again = true
    return
  }
  running = true
  try {
    const work = async () => {
      await syncAll()
      failures = 0
    }
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    if (locks?.request) {
      // Another tab of this member is already at it: that tab does the work.
      await locks.request(LOCK, { ifAvailable: true }, async (lock) => {
        if (lock) await work()
      })
    } else {
      await work()
    }
  } catch {
    failures++
    scheduleShareSync(Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (failures - 1)))
  } finally {
    running = false
    if (again) {
      again = false
      scheduleShareSync()
    }
  }
}

/** Starts watching (once per page): the index, the network and the tab's visibility. Returns a stop function. */
export function startShareSync(): () => void {
  if (started) return () => undefined
  started = true
  let lastRev = -1
  let lastStatus = ''
  const unsub = useLibraryStore.subscribe((s) => {
    if (s.status === 'ready' && (s.rev !== lastRev || lastStatus !== 'ready')) scheduleShareSync()
    lastRev = s.rev
    lastStatus = s.status
  })
  const onOnline = () => scheduleShareSync(1000)
  const onVisible = () => {
    if (!hidden()) scheduleShareSync(1000)
  }
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisible)
  if (useLibraryStore.getState().status === 'ready') scheduleShareSync()
  return () => {
    started = false
    unsub()
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', onVisible)
    if (timer) clearTimeout(timer)
    timer = null
  }
}
