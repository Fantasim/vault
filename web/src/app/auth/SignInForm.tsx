import { useEffect, useState, type FormEvent } from 'react'
import { Banner, Button, PasswordField, TextField } from '@/components/ui'
import { ApiError, loginMessage, retryClock } from '@/lib/api'
import { VaultCryptoError } from '@/lib/crypto'
import { AuthCard } from './AuthCard'
import { signIn } from './actions'
import { OpeningVault } from './screens'

export interface SignInFormProps {
  /** Name prefilled and fixed (unlocking this device with a session that is still good) */
  lockedName?: string
  /** Shown above the form: "you were signed out", etc. */
  notice?: string
  onHaveInvite?: () => void
}

/** Sign in, and unlock on a new device: the same form for everyone, admin included. */
export function SignInForm({ lockedName, notice, onHaveInvite }: SignInFormProps) {
  const [name, setName] = useState(lockedName ?? '')
  const [password, setPassword] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [lockedUntil, setLockedUntil] = useState<number | null>(null)
  const [, setNow] = useState(Date.now())

  // The lock ends by itself: re-render once a second until it does.
  useEffect(() => {
    if (!lockedUntil) return
    const t = setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= lockedUntil) {
        setLockedUntil(null)
        setError('')
      }
    }, 1000)
    return () => clearInterval(t)
  }, [lockedUntil])

  const locked = lockedUntil !== null && Date.now() < lockedUntil
  const canSubmit = name.trim().length > 0 && password.length > 0 && !working && !locked

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setError('')
    setWorking(true)
    try {
      await signIn({ username: name, password })
    } catch (err) {
      setWorking(false)
      setPassword('')
      if (err instanceof ApiError && err.code === 'slow_down') {
        const secs = err.retryAfter ?? 900
        setLockedUntil(Date.now() + secs * 1000)
        setError(
          `Too many tries. For your safety, signing in as ${name.trim().toLowerCase()} is paused. Try again at ${retryClock(secs)}.`,
        )
      } else if (err instanceof VaultCryptoError) {
        setError(err.code === 'cannot_unlock' ? 'Wrong name or password.' : err.message)
      } else setError(loginMessage(err))
    }
  }

  if (working) return <OpeningVault />

  const until = lockedUntil ? retryClock((lockedUntil - Date.now()) / 1000) : ''
  return (
    <AuthCard
      title={lockedName ? 'Unlock Vault' : 'Sign in'}
      intro={lockedName ? 'Type your password to open your files on this device.' : undefined}
      footer={
        onHaveInvite ? undefined : (
          <>Your password also unlocks your files on this device. You type it once per device.</>
        )
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        {notice ? <Banner tone="info">{notice}</Banner> : null}
        {error ? <Banner tone="error">{error}</Banner> : null}
        <TextField
          label="Your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          readOnly={Boolean(lockedName)}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
        />
        <PasswordField
          label="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          autoFocus={Boolean(lockedName)}
        />
        <Button type="submit" block disabled={!canSubmit}>
          {locked ? `Sign in at ${until}` : lockedName ? 'Unlock' : 'Sign in'}
        </Button>
      </form>
    </AuthCard>
  )
}

