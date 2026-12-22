import { Link } from '@tanstack/react-router'
import { Copy, KeyRound, Link2, LockOpen, Server, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { BackButton, Page, PageHeader } from '@/components/page'
import { Banner, Glass, Sealed } from '@/components/ui'
import { useIsPhone } from '@/lib/viewport'
import { Dashes, DeviceNode, KeyNode, Labelled, LockNode, PhotoTile, SealedBox, ServerNode, CrossChip } from './diagrams'
import { WhoCanSee } from './WhoCanSee'

/** A numbered step: one sentence as the title, one under it (a phone keeps the title only), then the picture. */
function Step({ title, sentence, children }: { title: string; sentence: string; children: ReactNode }) {
  return (
    <Glass className="v-panel flex flex-col gap-4 p-5 md:gap-5 md:p-[30px]">
      <div className="flex flex-col gap-1.5 md:gap-2">
        <h2 className="t-heading">{title}</h2>
        <p className="t-body-lg text-text-muted max-md:sr-only">{sentence}</p>
      </div>
      {children}
    </Glass>
  )
}

function Hero() {
  return (
    <Glass className="v-panel flex flex-col gap-4 p-5 md:gap-7 md:p-[34px]">
      <div className="flex items-start">
        <Labelled node={<DeviceNode />} label="Your device" sub="Your files start here" />
        <Dashes top="mt-7 md:mt-14" />
        <Labelled node={<LockNode />} label="Locked" sub="Before anything is sent" />
        <Dashes top="mt-7 md:mt-14" />
        <Labelled node={<ServerNode />} label="Vault's server" sub="Only sealed boxes" />
      </div>
      <h2 className="t-display max-md:text-[26px] max-md:leading-[1.1] max-md:tracking-[-0.02em]">
        Locked on your device. <br className="hidden md:block" />
        Only you hold the key.
      </h2>
    </Glass>
  )
}

function PasswordStays() {
  return (
    <Step title="1. Your password never leaves your device" sentence="It opens your files right here, and nobody is sent a copy.">
      <div className="flex flex-col items-center md:flex-row md:items-start">
        <div className="flex flex-col items-center gap-2 md:gap-3.5">
          <div className="v-glass flex items-center gap-3 rounded-tile p-3 md:gap-4 md:rounded-panel md:px-6 md:py-[22px]">
            <span aria-hidden="true" className="v-glass flex h-12 items-center rounded-control px-4 text-xl leading-none font-semibold tracking-[3px] md:h-[52px] md:px-5 md:text-[22px] md:tracking-[4px]">
              &bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;
            </span>
            <span aria-hidden="true" className="v-dash w-4 min-w-4 flex-none md:w-7 md:min-w-7" />
            <KeyNode size="mid" />
          </div>
          <span className="flex flex-col items-center gap-0.5 text-center">
            <span className="t-label max-md:text-sm max-md:font-normal max-md:text-text-muted">Your device</span>
            <span className="t-small text-text-muted max-md:sr-only">The password and key stay here</span>
          </span>
        </div>
        <div aria-hidden="true" className="flex flex-col items-center py-1.5 md:mt-[34px] md:min-w-10 md:flex-1 md:flex-row md:py-0">
          <span className="h-[18px] border-l-2 border-dashed border-control-border md:hidden" />
          <span className="v-dash hidden md:block" />
          <CrossChip className="size-10 md:mx-2 md:size-12" />
          <span className="h-[18px] border-l-2 border-dashed border-control-border md:hidden" />
          <span className="v-dash hidden md:block" />
        </div>
        <Labelled className="md:mt-[17px]" node={<ServerNode size="mid" />} label="Vault's server" sub="Never gets your password" subOnPhone />
      </div>
    </Step>
  )
}

function FileLocked() {
  const col = 'w-16 md:w-32'
  return (
    <Step title="2. Each file is locked before it is sent" sentence="The lock happens on your device, so only the sealed box travels.">
      <div className="flex items-start">
        <Labelled className={col} node={<PhotoTile />} label="Your photo" />
        <Dashes top="mt-8 md:mt-14" />
        <Labelled className={col} node={<span className="flex h-16 items-center md:h-28"><KeyNode size="mid" /></span>} label="Locked here" />
        <Dashes top="mt-8 md:mt-14" />
        <Labelled className={col} node={<SealedBox className="size-16 md:size-28" />} label="Sealed box" />
        <Dashes top="mt-8 md:mt-14" />
        <Labelled className={col} node={<span className="flex h-16 items-center md:h-28"><ServerNode size="mid" /></span>} label="Vault's server" />
      </div>
    </Step>
  )
}

function ServerStores() {
  return (
    <Step title="3. The server only stores sealed boxes" sentence="It cannot read the names or the photos, not even the small preview pictures.">
      <div className="flex flex-col gap-4 rounded-panel border border-dashed border-control-border p-4 md:gap-[18px] md:p-[22px]">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="v-chip">
            <Server size={22} />
          </span>
          <span className="t-label">Vault's server</span>
        </div>
        <div role="img" aria-label="Sealed boxes" className="grid grid-cols-4 gap-3 md:grid-cols-8">
          {Array.from({ length: 8 }, (_, i) => (
            <SealedBox key={i} className="aspect-square rounded-control" />
          ))}
        </div>
      </div>
    </Step>
  )
}

function WhatToKnow() {
  const row = 'items-start px-5 py-[18px] gap-4'
  return (
    <Glass className="v-panel flex flex-col gap-4 p-5 md:p-[30px]">
      <h2 className="t-heading">What to know</h2>
      <div className="flex flex-col gap-3">
        <Banner tone="warn" icon={<KeyRound className="size-5" aria-hidden="true" />} className={row}>
          Nobody can reset your password. If you forget it, your files are lost.
        </Banner>
        <Banner icon={<Trash2 className="size-5 text-text-muted" aria-hidden="true" />} className={row}>
          Deleted files leave Recently deleted after 12 hours. A safety copy can remain for up to 7 days. It is still sealed, so nobody can open it.
        </Banner>
        <Banner icon={<Copy className="size-5 text-text-muted" aria-hidden="true" />} className={row}>
          Vault keeps one copy of your files, with a snapshot every day kept for 7 days.
        </Banner>
        <Banner icon={<Link2 className="size-5 text-text-muted" aria-hidden="true" />} className={row}>
          If you share a link, anyone who has that link can open what you shared, until you stop it.
        </Banner>
        <Banner icon={<LockOpen className="size-5 text-text-muted" aria-hidden="true" />} className={row}>
          If you unlock a folder, the server can open the files in it, so music and videos play with less data. It still can&apos;t see their
          names. Lock it again at any time.
        </Banner>
      </div>
    </Glass>
  )
}

/**
 * The page "How it works" (docs/mockup/obsidian D-HowItWorks): the three-node diagram, three steps, who can see what, and
 * what to know. Every claim here is in docs/PROTOCOL.md (sections 1, 4, 5, 6.2). `back` is the back button of the header.
 */
export function HowItWorksView({ back }: { back: ReactNode }) {
  const phone = useIsPhone()
  return (
    <Page>
      <PageHeader
        title="How it works"
        back={back}
        actions={<Sealed variant={phone ? 'icon' : 'badge'} />}
      />
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-4 md:gap-6">
        <Hero />
        <PasswordStays />
        <FileLocked />
        <ServerStores />
        <WhoCanSee />
        <WhatToKnow />
        <div className="flex flex-col items-center gap-3 pt-2">
          <Sealed className="!h-[60px] !rounded-tile !pr-[26px] !pl-5 !text-lg" />
          <p className="t-body-lg text-center">Only you can open what is locked, and whoever has a link you shared.</p>
        </div>
      </div>
    </Page>
  )
}

/** Inside the app: the back button goes to Settings. */
export function HowItWorksInApp() {
  return <HowItWorksView back={<BackButton label="Back to Settings" render={<Link to="/settings" />} />} />
}

/** Before signing in: no shell and no router, only a way back to the form. */
export function HowItWorksPage({ onBack }: { onBack: () => void }) {
  return (
    <div className="h-full overflow-y-auto pt-[env(safe-area-inset-top)]">
      <HowItWorksView back={<BackButton label="Back" onClick={onBack} />} />
    </div>
  )
}
