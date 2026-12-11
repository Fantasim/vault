import { useInstall } from '@/lib/state'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** Remembers the browser's install prompt (Chrome, Edge, Android) so Settings can offer "Install Vault". */
export function initInstallPrompt(win: Window = window): void {
  win.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    const ev = e as BeforeInstallPromptEvent
    useInstall.getState().set({
      prompt: async () => {
        await ev.prompt()
        await ev.userChoice
        useInstall.getState().set({ prompt: null })
      },
    })
  })
  win.addEventListener('appinstalled', () => useInstall.getState().set({ installed: true, prompt: null }))
}
