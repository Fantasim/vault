import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Clock, Copy, Timer } from 'lucide-react'
import { Banner, Button, Dialog, Message, PasswordField, Ring, toast } from '@/components/ui'
import { api, messageFor } from '@/lib/api'
import { createDeviceLink, VaultCryptoError } from '@/lib/crypto'
import { useOnline } from '@/lib/state'
import { useIsPhone } from '@/lib/viewport'
import DeviceQr from './DeviceQr'
import { SETTINGS_DIALOG } from './options'

/** How long a code works (PROTOCOL 3.1). */
export const CODE_TTL_MS = 10 * 60 * 1000
/** How often the dialog asks whether the code was used, while it is on screen. */
export const POLL_MS = 2000

type Step =
  | { s: 'password' }
  | { s: 'code'; url: string; id: string; deadline: number }
  | { s: 'used' }
  | { s: 'expired' }
  | { s: 'ended' }

export function timeLeft(ms: number): string {
  const secs = Math.max(0, Math.ceil(ms / 1000))
  if (secs < 60) return `${secs} ${secs === 1 ? 'second' : 'seconds'} left`
  const mins = Math.ceil(secs / 60)
  return `${mins} ${mins === 1 ? 'minute' : 'minutes'} left`
}

/**
 * "Sign in on another device" (PROTOCOL 3.1): the password, then a QR code for 10 minutes, then whether it was used.
 * The master key is opened only inside the action that makes the code and is not kept. The code's secret lives in this
 * dialog's state only: closing the dialog (or leaving the page) cancels the code on the server and drops it.
 * Mounted only while open (and loaded only then: see DeviceLinkHost).
 */
export default function DeviceLinkDialog({ onClose }: { onClose: () => void }) {
  const online = useOnline()
  const phone = useIsPhone()
  const [step, setStep] = useState<Step>({ s: 'password' })
  const [password, setPassword] = useState('')
  const [working, setWorking] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  /** Our code is open on the server (so closing must cancel it). */
  const live = useRef(false)
  const closed = useRef(false)

  // Closing (unmount) cancels the code; so does leaving the page while it is on screen.
  useEffect(() => {
    closed.current = false
    const leave = () => {
      if (live.current) api.cancelDeviceLinkOnLeave()
    }
    window.addEventListener('pagehide', leave)
    return () => {
      closed.current = true
      window.removeEventListener('pagehide', leave)
      if (live.current) {
        live.current = false
        void api.cancelDeviceLink().catch(() => undefined)
      }
    }
  }, [])

  function cancelOwn() {
    if (!live.current) return
    live.current = false
    void api.cancelDeviceLink().catch(() => undefined)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!password || working) return
    setWorking(true)
    setPasswordError('')
    setError('')
    try {
      // The newest wrap and settings (the password may have changed on another device since this page loaded).
      const fresh = await api.me()
      const link = await createDeviceLink(fresh.user.username, password, fresh.kdf, fresh.wrap_master)
      setPassword('')
      const sentAt = Date.now() // the server's 10 minutes start after this, so the countdown never outlasts it
      await api.createDeviceLink({ id: link.id, auth: link.auth, wrap: link.wrap })
      if (closed.current) {
        void api.cancelDeviceLink().catch(() => undefined) // closed while the code was being made
        return
      }
      live.current = true
      setNow(Date.now())
      setStep({ s: 'code', url: `${window.location.origin}/#device=${link.secret}`, id: link.id, deadline: sentAt + CODE_TTL_MS })
    } catch (err) {
      if (err instanceof VaultCryptoError && err.code === 'cannot_unlock') setPasswordError('Wrong password.')
      else setError(messageFor(err))
    } finally {
      if (!closed.current) setWorking(false)
    }
  }

  // While the code is on screen: count down, and ask every 2 s whether it was used (TanStack pauses in a hidden tab).
  const code = step.s === 'code' ? step : null
  useEffect(() => {
    if (!code) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [code])
  useEffect(() => {
    if (code && now >= code.deadline) {
      cancelOwn() // the server would refuse it a moment later anyway
      setStep({ s: 'expired' })
    }
  }, [code, now])
  const poll = useQuery({
    queryKey: ['device-link', code?.id],
    queryFn: api.deviceLinkState,
    enabled: !!code,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  useEffect(() => {
    const d = poll.data
    if (!d || !code) return
    if (d.id === code.id && d.used_at) {
      live.current = false
      setStep({ s: 'used' })
    } else if (d.id !== code.id || !d.open) {
      // Replaced by a newer code (another tab or device), cancelled by a password change, or out of time.
      live.current = false
      setStep(Date.now() >= code.deadline ? { s: 'expired' } : { s: 'ended' })
    }
  }, [poll.data, code])

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      toast.success('Link copied. It works once, for 10 minutes.')
    } catch {
      toast.error("Couldn't copy the link.")
    }
  }

  const again = () => {
    setError('')
    setPasswordError('')
    setStep({ s: 'password' })
  }

  let body
  let actions
  if (step.s === 'password') {
    body = (
      <form id="device-link-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <p>Type your password to show a code. Scan it with the camera of your other device.</p>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {!online ? <Banner tone="warn">You're offline. Connect to show a code.</Banner> : null}
        <PasswordField
          label="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={passwordError}
          autoComplete="current-password"
          autoFocus
        />
      </form>
    )
    actions = (
      <>
        <Button key="cancel" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button key="show" type="submit" form="device-link-form" disabled={!password || !online} loading={working}>
          Show the code
        </Button>
      </>
    )
  } else if (step.s === 'code') {
    const left = Math.max(0, step.deadline - now)
    body = (
      <div className="flex flex-col items-center gap-4">
        <DeviceQr value={step.url} size={phone ? 216 : 232} />
        <div className="flex w-full items-center gap-3">
          <Ring
            value={(left / CODE_TTL_MS) * 100}
            size={56}
            label={`Time left: ${timeLeft(left)}`}
            amount={timeLeft(left)}
            center={<Timer className="size-5" aria-hidden="true" />}
          />
          <Banner tone="warn" className="flex-1">
            Anyone who scans this code can open your files for the next 10 minutes. Show it only to your own device.
          </Banner>
        </div>
      </div>
    )
    actions = (
      <>
        <Button key="cancel-code" variant="quiet" onClick={onClose}>
          Cancel the code
        </Button>
        <Button key="copy" variant="quiet" icon={<Copy className="size-5" aria-hidden="true" />} onClick={() => void copy(step.url)} autoFocus>
          Copy link
        </Button>
      </>
    )
  } else if (step.s === 'used') {
    body = (
      <Message icon={<Check aria-hidden="true" />} tone="ok" title="Signed in on the other device">
        Your files are open there now.
      </Message>
    )
    actions = (
      <Button key="done" onClick={onClose} autoFocus>
        Done
      </Button>
    )
  } else {
    body =
      step.s === 'expired' ? (
        <Message icon={<Clock aria-hidden="true" />} tone="warn" title="The code ran out">
          Codes work for 10 minutes. Show a new one when your other device is ready.
        </Message>
      ) : (
        <Message icon={<Clock aria-hidden="true" />} tone="warn" title="This code no longer works">
          A newer code took its place, or it was cancelled.
        </Message>
      )
    actions = (
      <>
        <Button key="close" variant="quiet" onClick={onClose}>
          Close
        </Button>
        <Button key="again" onClick={again} autoFocus>
          Show a new code
        </Button>
      </>
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
      title="Sign in on another device"
      persistent
      fixed
      className={SETTINGS_DIALOG}
      actions={actions}
    >
      {body}
    </Dialog>
  )
}
