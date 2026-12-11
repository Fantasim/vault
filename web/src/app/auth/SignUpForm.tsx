import { useEffect, useState, type FormEvent } from 'react'
import { Ticket, User } from 'lucide-react'
import { formatBytes } from '@/components/format'
import { Banner, Button, Checkbox, PasswordField, StrengthMeter, TextField } from '@/components/ui'
import { ApiError, messageFor } from '@/lib/api'
import { evaluatePassword, foldUsername, preparePasswordCheck } from '@/lib/crypto'
import { AuthCard } from './AuthCard'
import { signUp } from './actions'
import { OpeningVault } from './screens'

const NAME = /^[a-z0-9_-]{3,24}$/
const NAME_HINT = "3 to 24 letters, numbers, - or _. Capitals don't count."
const PASSWORD_HINT = 'Four or five unusual words with spaces are easy to type and very hard to guess.'

export interface SignUpFormProps {
  /** "setup": the first account (the admin). "join": someone invited by the admin. */
  mode: 'setup' | 'join'
  /** Invite code from the link; null when the first admin has to type the code from `vault invite` */
  invite: string | null
  /** Space the invite gives, in bytes (null = no limit) */
  quota?: number | null
  onHaveAccount?: () => void
}

/** Sign-up for the first admin and for invited members: name, strong password, repeat, no-reset box. */
export function SignUpForm({ mode, invite, quota, onHaveAccount }: SignUpFormProps) {
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [understood, setUnderstood] = useState(false)
  const [working, setWorking] = useState(false)
  const [nameError, setNameError] = useState('')
  const [codeError, setCodeError] = useState('')
  const [error, setError] = useState('')
  const [, setReady] = useState(false)

  useEffect(() => {
    let live = true
    void preparePasswordCheck().then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [])

  const folded = foldUsername(name)
  const check = password ? evaluatePassword(password, [folded]) : null
  const same = again.length > 0 && again === password
  const needsCode = mode === 'setup' && !invite
  const canSubmit =
    NAME.test(folded) && !!check?.ok && same && understood && (!needsCode || code.trim().length > 0) && !working

  async function submit(e: FormEvent) {
    e.preventDefault()
    setNameError('')
    setCodeError('')
    setError('')
    if (!NAME.test(folded)) {
      setNameError('Use 3 to 24 letters, numbers, - or _.')
      return
    }
    if (!canSubmit) return
    setWorking(true)
    try {
      await signUp({ username: name, password, invite: invite ?? code.trim() })
    } catch (err) {
      setWorking(false)
      if (err instanceof ApiError && err.code === 'name_taken') setNameError(messageFor(err))
      else if (err instanceof ApiError && err.code === 'bad_invite') {
        if (needsCode) setCodeError('That code is not valid. Run `vault invite` on the server for a new one.')
        else setError(messageFor(err))
      } else setError(messageFor(err))
    }
  }

  if (working) return <OpeningVault password />

  const title = mode === 'setup' ? 'Set up Vault' : 'Join Vault'
  const intro = mode === 'setup' ? 'You are the first one here, so this account will be the admin. Only the admin can invite others.' : undefined
  const badge = mode === 'join' && quota ? `${formatBytes(quota)} of space` : undefined
  const passwordHint = check && !check.ok ? (check.tips[0] ?? PASSWORD_HINT) : PASSWORD_HINT

  return (
    <AuthCard
      title={title}
      intro={intro}
      badge={badge}
      actions={
        <Button type="submit" form="sign-up-form" size="lg" block disabled={!canSubmit}>
          {mode === 'setup' ? 'Create my account' : 'Join'}
        </Button>
      }
      aside={
        onHaveAccount ? (
          <Button variant="quiet" block onClick={onHaveAccount}>
            I already have an account
          </Button>
        ) : undefined
      }
    >
      <form id="sign-up-form" onSubmit={submit} className="flex flex-col gap-3" noValidate>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {needsCode ? (
          <TextField
            label="Setup code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            error={codeError}
            hint="Run `vault invite` on the server to get it."
            icon={<Ticket className="size-5" aria-hidden="true" />}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        ) : null}
        <TextField
          label="Your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={nameError}
          hint={name && !NAME.test(folded) ? NAME_HINT : undefined}
          icon={<User className="size-5" aria-hidden="true" />}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
        />
        <PasswordField
          label="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          hint={passwordHint}
          below={<StrengthMeter result={check} />}
        />
        <PasswordField
          label="Type it again"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          autoComplete="new-password"
          hint={again && !same ? 'Not the same yet.' : undefined}
        />
        <Checkbox checked={understood} onCheckedChange={setUnderstood} className="min-h-0 py-0">
          I understand nobody can reset my password
        </Checkbox>
      </form>
    </AuthCard>
  )
}
