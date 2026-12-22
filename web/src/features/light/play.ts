import { usePrefs } from '@/lib/state'
import { useIsPhone } from '@/lib/viewport'
import type { LibFile } from '@/features/library/types'

/** On until the member says otherwise on phones; off on computers. */
function byDefault(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(max-width: 767px)').matches
}

/** "Use less data" on this device, right now (outside React: the music engine). */
export function lessData(): boolean {
  return usePrefs.getState().lessData ?? byDefault()
}

export function useLessData(): [boolean, (on: boolean) => void] {
  const phone = useIsPhone()
  const chosen = usePrefs((s) => s.lessData)
  const set = usePrefs((s) => s.setLessData)
  return [chosen ?? phone, set]
}

// A light copy that did not play (damaged, or removed meanwhile): the original is used for the rest of the visit.
const bad = new Set<string>()
export function lightFailed(file: LibFile): void {
  if (file.light) bad.add(file.light.id)
}

/** Does playing this file read its light copy? */
export function playsLight(file: LibFile, less = lessData()): boolean {
  return less && !!file.light && !bad.has(file.light.id)
}
