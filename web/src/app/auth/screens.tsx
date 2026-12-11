import { Check, Clock, LogOut, TriangleAlert, WifiOff } from 'lucide-react'
import { Button, Spinner } from '@/components/ui'
import { AuthMessage, AuthWait } from './AuthCard'

const ICON = { size: 44, strokeWidth: 1.25, 'aria-hidden': true } as const

/**
 * Right after the password: the keys are worked out on this device (about a second). With a password in play the
 * screen tells both steps; while the page just opens, only the second.
 */
export function OpeningVault({ password }: { password?: boolean }) {
  return (
    <AuthWait label="Opening your vault">
      {password ? (
        <div className="flex items-center gap-4">
          <span aria-hidden="true" className="v-chip">
            <Check size={24} strokeWidth={2.25} />
          </span>
          <span className="t-heading">Checking your password</span>
        </div>
      ) : null}
      <div className="flex items-center gap-4">
        <span aria-hidden="true" className="flex w-11 justify-center">
          <Spinner className="size-10 text-gold" />
        </span>
        <span className="t-heading">Opening your files</span>
      </div>
    </AuthWait>
  )
}

export function InviteInvalid({ onHaveAccount }: { onHaveAccount: () => void }) {
  return (
    <AuthMessage
      icon={<Clock {...ICON} />}
      tone="warn"
      title="This invite can't be used"
      action={
        <Button size="lg" block onClick={onHaveAccount}>
          I already have an account
        </Button>
      }
    >
      This invite has expired or was already used. Ask Louis for a new one.
    </AuthMessage>
  )
}

/** After "Sign out of this device", or when the server ended the session (it does so after 30 days without use). */
export function SignedOutNotice({ expired, onSignIn }: { expired: boolean; onSignIn: () => void }) {
  return (
    <AuthMessage
      icon={<LogOut {...ICON} />}
      title="You are signed out"
      action={
        <Button size="lg" block onClick={onSignIn}>
          Sign in
        </Button>
      }
    >
      {expired
        ? 'Vault signed you out of this device, usually after 30 days without use. Your files are safe.'
        : 'You are signed out of this device. Your files are safe.'}
    </AuthMessage>
  )
}

export function UnsupportedBrowser() {
  return (
    <AuthMessage icon={<TriangleAlert {...ICON} />} tone="warn" title="This browser can't run Vault">
      This browser can't keep Vault safely on this device. Open Vault in a normal window of an up-to-date browser.
    </AuthMessage>
  )
}

export function ServerDown({ onRetry }: { onRetry: () => void }) {
  return (
    <AuthMessage
      icon={<WifiOff {...ICON} />}
      tone="warn"
      title="Couldn't reach Vault"
      action={
        <Button size="lg" block onClick={onRetry}>
          Try again
        </Button>
      }
    >
      Check your connection, then try again.
    </AuthMessage>
  )
}
