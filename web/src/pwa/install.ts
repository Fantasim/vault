import { useInstall } from '@/lib/state'

/** iPhone and iPad (including iPadOS, which calls itself a Mac with a touch screen) in a normal browser tab. */
export function isIosBrowserTab(nav: { userAgent: string; platform?: string; maxTouchPoints?: number } = navigator, standalone = isStandalone()): boolean {
  const ios = /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1)
  return ios && !standalone
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const nav = navigator as Navigator & { standalone?: boolean }
  return window.matchMedia?.('(display-mode: standalone)').matches === true || nav.standalone === true
}

export type InstallMode = 'installed' | 'prompt' | 'ios-manual' | 'unavailable'

/** What Settings and the install card should offer on this device. */
export function installMode(s: { installed: boolean; prompt: unknown }, iosTab: boolean): InstallMode {
  if (s.installed) return 'installed'
  if (s.prompt) return 'prompt'
  if (iosTab) return 'ios-manual'
  return 'unavailable'
}

export function useInstallMode(): InstallMode {
  const install = useInstall()
  return installMode(install, isIosBrowserTab())
}
