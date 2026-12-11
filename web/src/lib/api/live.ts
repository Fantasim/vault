// Helpers for keeping numbers on screen true. The member's own figures live in features/library/live.ts; this file is
// what the admin page uses (it must refetch every 30 s while visible and after each admin action).
import { useEffect } from 'react'

export { afterChange, refreshAccount, refreshAdmin } from '@/features/library/live'

/** Runs `fn` every `ms` while the page is visible, and once when it becomes visible again after being hidden. */
export function useVisibleInterval(fn: () => void, ms: number): void {
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') fn()
    }
    const t = window.setInterval(tick, ms)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [fn, ms])
}
