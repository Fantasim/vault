import type { ReactNode } from 'react'
import { useState } from 'react'
import { LogoMark } from '@/components/logo'
import { Button, Dialog } from '@/components/ui'
import { useInstall } from '@/lib/state'
import { IosInstallSheet } from '@/pwa/IosInstallSheet'
import { SETTINGS_DIALOG } from './options'
import { useInstallMode, type InstallMode } from '@/pwa/install'

/** "Install Vault": the browser's own prompt behind a short question, or the three steps for Safari on an iPhone. */
function InstallDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const install = useInstall()
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Install Vault"
      fixed
      className={SETTINGS_DIALOG}
      actions={
        <>
          <Button variant="quiet" onClick={() => onOpenChange(false)}>
            Not now
          </Button>
          <Button
            onClick={() => {
              onOpenChange(false)
              void install.prompt?.()
            }}
          >
            Install
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-4">
        <LogoMark size={56} className="!shadow-none" />
        <span className="v-hint">{window.location.host}</span>
      </div>
      <p>Opens in its own window, like an app.</p>
    </Dialog>
  )
}

/** What a screen needs to offer "Install Vault": whether to, how, and the dialogs to render once. */
export function useInstallFlow(): { installed: boolean; mode: InstallMode; start: () => void; dialogs: ReactNode } {
  const installed = useInstall((s) => s.installed)
  const mode = useInstallMode()
  const [asking, setAsking] = useState(false)
  const [steps, setSteps] = useState(false)
  return {
    installed,
    mode,
    start: () => (mode === 'prompt' ? setAsking(true) : setSteps(true)),
    dialogs: (
      <>
        <InstallDialog open={asking} onOpenChange={setAsking} />
        <IosInstallSheet open={steps} onOpenChange={setSteps} />
      </>
    ),
  }
}
