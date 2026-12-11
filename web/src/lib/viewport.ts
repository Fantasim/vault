import { useEffect, useState } from 'react'

function useMatches(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const m = window.matchMedia(query)
    const on = () => setMatches(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return matches
}

/** True on phones: the layout switches to bottom sheets and tabs below 768 px (Tailwind `md`). */
export function useIsPhone(): boolean {
  return useMatches('(max-width: 767px)')
}

/** True while the window is at least `px` wide (the folder screen shows its right column from 1024). */
export function useMinWidth(px: number): boolean {
  return useMatches(`(min-width: ${px}px)`)
}
