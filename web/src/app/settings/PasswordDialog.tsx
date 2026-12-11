import { useEffect, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Dialog, PasswordField, StrengthMeter, toast } from '@/components/ui'
import { ApiError, api, messageFor, qk, type Me } from '@/lib/api'
import { changePassword, evaluatePassword, preparePasswordCheck, VaultCryptoError } from '@/lib/crypto'
import { SETTINGS_DIALOG } from './options'

/** Change password: the old one is proven on this device, only locked material is sent (the server never sees a password). */
export function PasswordDialog({ me, open, onOpenChange }: { me: Me; open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [working, setWorking] = useState(false)
  const [currentError, setCurrentError] = useState('')
  const [error, setError] = useState('')
  const [, setReady] = useState(false)

  useEffect(() => {
    let live = true
    void preparePasswordCheck().then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [])

  const check = next ? evaluatePassword(next, [me.user.username]) : null
  const same = again.length > 0 && again === next
  const canSubmit = current.length > 0 && !!check?.ok && same && !working

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setCurrentError('')
    setError('')
    setWorking(true)
    try {
      const out = await changePassword(me.user.username, current, me.kdf, me.wrap_master, next)
      await api.changePassword({ old_auth: out.oldAuth, kdf: out.kdf, auth: out.auth, wrap_master: out.wrapMaster })
      await qc.invalidateQueries({ queryKey: qk.me })
      setCurrent('')
      setNext('')
      setAgain('')
      onOpenChange(false)
      toast.success('Password changed')
    } catch (err) {
      const wrong =
        (err instanceof VaultCryptoError && err.code === 'cannot_unlock') ||
        (err instanceof ApiError && err.code === 'bad_login')
      if (wrong) setCurrentError("That's not your current password.")
      else setError(messageFor(err))
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Change password"
      persistent
      fixed
      className={SETTINGS_DIALOG}
      actions={
        <>
          <Button variant="quiet" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="change-password-form" disabled={!canSubmit} loading={working}>
            Change password
          </Button>
        </>
      }
    >
      <form id="change-password-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <PasswordField
          label="Current password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          error={currentError}
          autoComplete="current-password"
        />
        <PasswordField
          label="New password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          autoComplete="new-password"
          below={<StrengthMeter result={check} />}
        />
        <PasswordField
          label="Type it again"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          autoComplete="new-password"
          hint={again && !same ? 'Not the same yet.' : undefined}
        />
        <p>Changing it is instant. Your files stay as they are.</p>
      </form>
    </Dialog>
  )
}
