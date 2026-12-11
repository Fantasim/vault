import { useCallback, useEffect, useRef, useState } from 'react'
import { Clock, LogOut, UserCheck, WifiOff } from 'lucide-react'
import { Button, Spinner } from '@/components/ui'
import { ApiError, retryClock, type Me } from '@/lib/api'
import type { SessionKeys } from '@/lib/crypto'
import { deviceSecret, forgetDeviceCode, wipeDeviceSecret } from '@/app/device-code'
import { useSession } from '@/lib/state'
import { AuthMessage, AuthWait } from './AuthCard'
import { acceptCode, claimWithCode, refuseCode, signOutForCode } from './actions'

const ICON = { size: 44, strokeWidth: 1.25, 'aria-hidden': true } as const

type Phase = 'wait' | 'ask' | 'working' | 'confirm' | 'bad' | 'slow' | 'offline'

/**
 * This device opened the address of a QR code shown on a signed-in device (PROTOCOL 3.1): "Signing you in", then the
 * account it opened, named, and nothing of it until the person presses Continue: whoever sent the link cannot slip
 * someone into their own account unnoticed (PROTOCOL 3.1). A code that is used, cancelled, expired or not a code at all
 * says so and leads to the normal sign-in. A device already signed in as someone asks before signing them out.
 *
 * `signedInAs` is the name signed in on this device: undefined while that is not known yet, null for nobody.
 */
export function DeviceLanding({
  signedInAs,
  serverDown,
  onRetry,
}: {
  signedInAs: string | null | undefined
  serverDown: boolean
  onRetry: () => void
}) {
  const code = useSession((s) => s.deviceCode)
  const [phase, setPhase] = useState<Phase>(code === 'bad' ? 'bad' : 'wait')
  const [retryAfter, setRetryAfter] = useState(0)
  const [busy, setBusy] = useState(false)
  const decided = useRef(false)
  /** The account the code opened, held here (never stored) until Continue */
  const claimed = useRef<{ me: Me; keys: SessionKeys } | null>(null)

  const run = useCallback(async (signOutFirst: boolean) => {
    const secret = deviceSecret()
    if (!secret) {
      setPhase('bad')
      return
    }
    setPhase('working')
    try {
      if (signOutFirst) await signOutForCode()
      claimed.current = await claimWithCode(secret)
      wipeDeviceSecret() // used up: the secret is of no more use
      setPhase('confirm')
    } catch (e) {
      if (e instanceof ApiError && e.code === 'slow_down') {
        setRetryAfter(e.retryAfter ?? 60)
        setPhase('slow')
      } else if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) {
        setPhase('offline') // the code may still work: keep it for "Try again"
      } else {
        wipeDeviceSecret()
        setPhase('bad')
      }
    }
  }, [])

  // Once it is known who (if anyone) is signed in here: ask first, or go.
  useEffect(() => {
    if (phase !== 'wait' || decided.current || signedInAs === undefined) return
    decided.current = true
    if (signedInAs) setPhase('ask')
    else void run(false)
  }, [phase, signedInAs, run])

  if (phase === 'confirm' && claimed.current) {
    const name = claimed.current.me.user.username
    const finish = async (accept: boolean) => {
      const c = claimed.current
      setBusy(true)
      try {
        if (accept && c) await acceptCode(c)
        else await refuseCode()
      } finally {
        claimed.current = null
        forgetDeviceCode() // the app (Continue) or the normal sign-in (not me)
      }
    }
    return (
      <AuthMessage
        icon={<UserCheck {...ICON} />}
        title={`Signed in as ${name}`}
        action={
          <div className="flex flex-col gap-3">
            <Button size="lg" block loading={busy} onClick={() => void finish(true)}>
              Continue
            </Button>
            <Button size="lg" variant="quiet" block disabled={busy} onClick={() => void finish(false)}>
              This is not me: sign out
            </Button>
          </div>
        }
      >
        {`This device now opens ${name}'s files.`}
      </AuthMessage>
    )
  }

  if (phase === 'bad') {
    return (
      <AuthMessage
        icon={<Clock {...ICON} />}
        tone="warn"
        title="This code no longer works"
        action={
          <Button size="lg" block onClick={forgetDeviceCode}>
            Sign in
          </Button>
        }
      >
        Codes work once, for 10 minutes. Show a new one on your signed-in device.
      </AuthMessage>
    )
  }

  if (phase === 'ask' && signedInAs) {
    return (
      <AuthMessage
        icon={<LogOut {...ICON} />}
        title={`Sign out of ${signedInAs} and sign in with this code?`}
        action={
          <div className="flex flex-col gap-3">
            <Button size="lg" block onClick={() => void run(true)}>
              Sign out and continue
            </Button>
            <Button size="lg" variant="quiet" block onClick={forgetDeviceCode}>
              Stay signed in as {signedInAs}
            </Button>
          </div>
        }
      >
        This device is signed in as {signedInAs}. The code signs in the person who showed it.
      </AuthMessage>
    )
  }

  if (phase === 'slow') {
    return (
      <AuthMessage
        icon={<Clock {...ICON} />}
        tone="warn"
        title="Too many tries"
        action={
          <Button size="lg" block onClick={() => void run(false)}>
            Try again
          </Button>
        }
      >
        {`For your safety, signing in from here is paused. Try again at ${retryClock(retryAfter)}.`}
      </AuthMessage>
    )
  }

  if (phase === 'offline' || (phase === 'wait' && serverDown)) {
    return (
      <AuthMessage
        icon={<WifiOff {...ICON} />}
        tone="warn"
        title="Couldn't reach Vault"
        action={
          <Button
            size="lg"
            block
            onClick={() => {
              if (phase === 'offline' && decided.current) void run(false)
              else onRetry()
            }}
          >
            Try again
          </Button>
        }
      >
        Check your connection, then try again.
      </AuthMessage>
    )
  }

  return (
    <AuthWait label="Signing you in">
      <div className="flex items-center gap-4">
        <span aria-hidden="true" className="flex w-11 justify-center">
          <Spinner className="size-10 text-gold" />
        </span>
        <span className="t-heading">Signing you in</span>
      </div>
    </AuthWait>
  )
}
