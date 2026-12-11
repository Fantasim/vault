import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Copy, Link2, Send, Unlink } from 'lucide-react'
import { Banner, Button, Dialog, KindIcon, Message, PasswordField, Ring, Segmented, Spinner, StrengthMeter, Switch, toast } from '@/components/ui'
import { formatBytes } from '@/components/format'
import { useThumb } from '@/features/viewer/useThumb'
import { useLibraryStore } from '@/features/library/store'
import { api, messageFor, qk, type Share } from '@/lib/api'
import { evaluatePassword, preparePasswordCheck } from '@/lib/crypto'
import { useOnline } from '@/lib/state'
import { SHARE_PASSWORD_MIN, createShare, entriesFor, linkOf, type ShareDuration, type ShareTarget } from './model'
import { useStandingShare } from './queries'
import { count, opensText, untilText } from './words'

const DURATIONS: { value: ShareDuration; label: string }[] = [
  { value: '1', label: '1 day' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: 'never', label: 'Never' },
]

/** Above this many files the dialog shows how far the preparing got (smaller ones are done in a blink). */
const SHOW_PROGRESS_FROM = 200

type Step =
  | { s: 'form' }
  | { s: 'working'; done: number; total: number }
  | { s: 'done'; link: string; share: Share }
  | { s: 'stop'; share: Share }

/** The shared item at the top of every step: its picture or kind icon, its name, and what it holds. */
function ItemHead({ target }: { target: ShareTarget }) {
  const file = useLibraryStore((s) => (target.kind === 'file' ? s.files.get(target.id) : undefined))
  const folder = useLibraryStore((s) => (target.kind === 'folder' ? s.folders.get(target.id) : undefined))
  const files = useLibraryStore((s) => s.files)
  const thumb = useThumb(file)
  const n = useMemo(() => (target.kind === 'folder' ? entriesFor(target, useLibraryStore.getState()).length : 0), [target, files])
  const name = file?.name ?? folder?.name ?? ''
  return (
    <div className="flex items-center gap-3.5">
      {thumb ? (
        <img src={thumb} alt="" className="size-[52px] flex-none rounded-chip object-cover" />
      ) : (
        <span aria-hidden="true" className="v-chip v-chip--gold size-[52px]">
          <KindIcon kind={file ? file.kind : 'folder'} size={26} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="t-label v-clip" title={name}>
          {name}
        </span>
        <span className="v-hint">{file ? formatBytes(file.size) : `${count(n)} ${n === 1 ? 'file' : 'files'}`}</span>
      </div>
    </div>
  )
}

/** The link, whole: it wraps instead of being cut, and one click selects it. */
function LinkBox({ link }: { link: string | null }) {
  return (
    <div className="v-field">
      <span id="share-link-label" className="v-label">
        Link
      </span>
      {link ? (
        <textarea
          aria-labelledby="share-link-label"
          readOnly
          rows={Math.max(2, Math.ceil(link.length / 30))}
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className="v-input !h-auto w-full resize-none py-3 font-mono text-[15px] leading-snug break-all"
          spellCheck={false}
        />
      ) : (
        <div className="v-input" role="status" aria-label="Opening the link">
          <Spinner className="size-5" />
        </div>
      )}
    </div>
  )
}

function useCopy() {
  return async (link: string | null) => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      toast.success('Link copied. Paste it into a message or an email.')
    } catch {
      toast.error("Couldn't copy the link. Select it and copy it yourself.")
    }
  }
}

/**
 * Share (PROTOCOL 4.6): how long the link works, an optional password, then the link to copy or send. An item that
 * already has a link that works shows that link (copy it, stop it, or make another one). The link's secret only lives
 * in this dialog's state and in the link itself; the password is dropped once the link is made.
 */
export default function ShareDialog({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const online = useOnline()
  const qc = useQueryClient()
  const copy = useCopy()
  const existing = useStandingShare(target.id)
  const [another, setAnother] = useState(false)
  const [step, setStep] = useState<Step>({ s: 'form' })
  // "Stop sharing" from Details: the question first, as soon as the link is known.
  const askedStop = useRef(false)
  useEffect(() => {
    if (target.stop && existing && !askedStop.current) {
      askedStop.current = true
      setStep({ s: 'stop', share: existing })
    }
  }, [target.stop, existing])
  const [duration, setDuration] = useState<ShareDuration>('7')
  const [withPassword, setWithPassword] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [shownLink, setShownLink] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
    }
  }, [])
  useEffect(() => {
    if (!withPassword) return
    let live = true
    void preparePasswordCheck().then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [withPassword])

  // An item that already has a working link: show it (opened from owner_wrap on this device).
  const showing = step.s === 'form' && existing && !another ? existing : step.s === 'stop' ? step.share : null
  useEffect(() => {
    if (!showing || step.s === 'stop') return
    let live = true
    setShownLink(null)
    linkOf(showing).then(
      (l) => live && setShownLink(l),
      () => live && setError("This link can't be shown on this device."),
    )
    return () => {
      live = false
    }
  }, [showing?.id, step.s]) // eslint-disable-line react-hooks/exhaustive-deps

  const check = withPassword && password ? evaluatePassword(password, []) : null
  const passwordOk = !withPassword || password.length >= SHARE_PASSWORD_MIN
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!online || !passwordOk || step.s !== 'form') return
    setError('')
    const total = entriesFor(target).length
    setStep({ s: 'working', done: 0, total })
    try {
      const made = await createShare(target, { duration, password: withPassword ? password : undefined }, (done, all) => {
        if (!closed.current) setStep({ s: 'working', done, total: all })
      })
      setPassword('')
      void qc.invalidateQueries({ queryKey: qk.shares })
      if (!closed.current) setStep({ s: 'done', link: made.link, share: made.share })
    } catch (err) {
      if (!closed.current) {
        setError(messageFor(err))
        setStep({ s: 'form' })
      }
    }
  }

  async function stop(share: Share) {
    try {
      await api.stopShare(share.id)
      await qc.invalidateQueries({ queryKey: qk.shares })
      toast('Link stopped. It no longer opens.')
      onClose()
    } catch (err) {
      setError(messageFor(err))
    }
  }

  function send(link: string | null) {
    if (!link || !canShare) return
    void navigator.share({ url: link }).catch(() => undefined)
  }

  let body: ReactNode
  let actions: ReactNode
  if (step.s === 'stop') {
    body = (
      <Message icon={<Unlink aria-hidden="true" />} tone="warn" title="Stop this link?">
        People who have it can no longer open it. What they already saved stays with them.
      </Message>
    )
    actions = (
      <>
        <Button key="keep" variant="quiet" onClick={() => (target.stop ? onClose() : setStep({ s: 'form' }))} autoFocus>
          Keep it
        </Button>
        <Button key="stop" variant="danger" onClick={() => void stop(step.share)}>
          Stop the link
        </Button>
      </>
    )
  } else if (step.s === 'working') {
    const big = step.total >= SHOW_PROGRESS_FROM
    body = (
      <div role="status" className="flex flex-1 flex-col items-center justify-center gap-4 py-6 text-center">
        {big ? (
          <Ring value={step.total ? (step.done / step.total) * 100 : 0} size={88} label="Preparing the files" amount={`${count(step.done)} of ${count(step.total)}`} />
        ) : (
          <Spinner className="size-10" />
        )}
        <p className="t-label">{big ? `Preparing ${count(step.total)} files` : 'Making the link'}</p>
      </div>
    )
    actions = null
  } else if (step.s === 'done' || showing) {
    const link = step.s === 'done' ? step.link : shownLink
    const share = step.s === 'done' ? step.share : showing!
    body = (
      <div className="flex flex-col gap-4">
        <ItemHead target={target} />
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <LinkBox link={link} />
        {step.s === 'done' ? null : (
          <div className="flex items-center justify-between gap-3">
            <p className="v-hint min-w-0">
              Works {untilText(share)}
              {share.has_password ? ', with a password' : ''} · {opensText(share.opens)}
            </p>
            <Button
              variant="quiet"
              size="sm"
              className="flex-none text-danger"
              icon={<Unlink className="size-5" aria-hidden="true" />}
              onClick={() => setStep({ s: 'stop', share })}
            >
              Stop sharing
            </Button>
          </div>
        )}
        <Banner tone="warn">Anyone with this link can open it. You can stop it at any time.</Banner>
      </div>
    )
    actions =
      step.s === 'done' ? (
        <>
          <Button key="done" variant="quiet" onClick={onClose}>
            Done
          </Button>
          {canShare ? (
            <Button key="send" variant="glass" icon={<Send className="size-5" aria-hidden="true" />} onClick={() => send(link)}>
              Send…
            </Button>
          ) : null}
          <Button key="copy" icon={<Copy className="size-5" aria-hidden="true" />} onClick={() => void copy(link)} autoFocus>
            Copy link
          </Button>
        </>
      ) : (
        <>
          <Button key="another" variant="glass" disabled={!online} onClick={() => setAnother(true)}>
            Make another
          </Button>
          <Button key="copy" icon={<Copy className="size-5" aria-hidden="true" />} disabled={!link} onClick={() => void copy(link)}>
            Copy link
          </Button>
        </>
      )
  } else {
    body = (
      <form id="share-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <ItemHead target={target} />
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {!online ? <Banner tone="warn">You're offline. Connect to share.</Banner> : null}
        <div className="v-field">
          <span id="share-until" className="v-label">
            Stops working after
          </span>
          <Segmented
            aria-label="Stops working after"
            value={duration}
            onValueChange={setDuration}
            options={DURATIONS}
            className="w-full [&>*]:flex-1 [&>*]:!px-2 [&>*]:whitespace-nowrap"
          />
        </div>
        <Switch checked={withPassword} onCheckedChange={setWithPassword}>
          Ask for a password
        </Switch>
        {withPassword ? (
          <PasswordField
            label="Password for the link"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            hint="You'll have to tell them the password yourself."
            error={password && password.length < SHARE_PASSWORD_MIN ? `At least ${SHARE_PASSWORD_MIN} characters.` : undefined}
            below={<StrengthMeter result={ready ? check : null} />}
            autoFocus
          />
        ) : null}
      </form>
    )
    actions = (
      <>
        <Button key="cancel" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button key="create" type="submit" form="share-form" icon={<Link2 className="size-5" aria-hidden="true" />} disabled={!online || !passwordOk || (withPassword && !password)}>
          Create link
        </Button>
      </>
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && step.s !== 'working') onClose()
      }}
      title={step.s === 'done' ? 'Link ready' : 'Share'}
      persistent
      fixed
      // One size for every step, tall enough for the password and its meter without scrolling on a computer.
      className="!h-[min(640px,92dvh)] sm:!h-[600px]"
      closeButton={step.s !== 'working'}
      actions={actions}
    >
      {body}
    </Dialog>
  )
}
