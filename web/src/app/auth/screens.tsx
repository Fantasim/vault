import type { ReactNode } from 'react'
import { Button, Spinner } from '@/components/ui'
import { AuthCard } from './AuthCard'

/** Right after the password: the keys are worked out on this device (about a second). */
export function OpeningVault({ children }: { children?: ReactNode }) {
  return (
    <AuthCard title="Opening your vault…" intro="Unlocking your files on this device, about a second.">
      <div className="flex justify-center py-2 text-mint" role="status" aria-label="Opening your vault">
        <Spinner className="size-9" />
      </div>
      {children}
    </AuthCard>
  )
}

export function InviteInvalid({ onHaveAccount }: { onHaveAccount: () => void }) {
  return (
    <AuthCard
      title="This invite can't be used"
      intro="This invite has expired or was already used. Ask Louis for a new one."
    >
      <Button variant="secondary" block onClick={onHaveAccount}>
        I already have an account
      </Button>
    </AuthCard>
  )
}

export function SignedOutNotice({ onSignIn }: { onSignIn: () => void }) {
  return (
    <AuthCard title="You are signed out" intro="You are signed out of this device. Your files are safe.">
      <Button block onClick={onSignIn}>
        Sign in
      </Button>
    </AuthCard>
  )
}

export function UnsupportedBrowser() {
  return (
    <AuthCard
      title="This browser can't run Vault"
      intro="This browser can't keep Vault safely on this device. Open Vault in a normal window of an up-to-date browser."
      footer="Works in recent Safari, Chrome, Edge and Firefox, on computers and phones."
    />
  )
}

export function ServerDown({ onRetry }: { onRetry: () => void }) {
  return (
    <AuthCard title="Couldn't reach Vault" intro="Check your connection, then try again.">
      <Button block onClick={onRetry}>
        Try again
      </Button>
    </AuthCard>
  )
}
