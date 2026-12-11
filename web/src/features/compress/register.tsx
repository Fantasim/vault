// Registers the "make smaller" step with the upload engine (features/upload/pre-add.ts). main.tsx imports this module.
// The dialog and the heavy codecs load only when a batch holds photos or videos, and the dialog mounts in its own
// small React root so no screen needs to host it.
import { createRoot } from 'react-dom/client'
import { usePrefs } from '@/lib/state'
import { registerShrinkHandler } from '@/features/upload/engine'
import { registerPreAddStep, type AddEntry } from '@/features/upload/pre-add'
import { planBatch } from './levels'

let queue: Promise<unknown> = Promise.resolve()

async function showDialog(entries: AddEntry[], auto: boolean): Promise<AddEntry[] | null> {
  const [{ CompressDialog }, { cleanupScratch }] = await Promise.all([import('./CompressDialog'), import('./video')])
  void cleanupScratch()
  const host = document.createElement('div')
  host.id = 'vault-compress-root'
  document.body.appendChild(host)
  const root = createRoot(host)
  return new Promise((resolve) => {
    root.render(
      <CompressDialog
        entries={entries}
        auto={auto}
        onResult={(result) => {
          // Let the dialog's closing animation finish before it is taken away.
          setTimeout(() => {
            root.unmount()
            host.remove()
          }, 250)
          resolve(result)
        }}
      />,
    )
  })
}

/** The step itself, exported for tests. Batches are handled one after the other. */
export async function makeSmallerStep(entries: AddEntry[]): Promise<AddEntry[] | null> {
  const plan = planBatch(entries)
  if (plan.photos.length === 0 && plan.videos.length === 0) return entries
  const pref = usePrefs.getState().smaller
  if (pref === 'keep') return entries
  const run = queue.then(() => showDialog(entries, pref === 'smaller'))
  queue = run.catch(() => undefined)
  return run
}

registerPreAddStep(makeSmallerStep)

// A video over 20 GB can be made smaller from the adding panel ("Make it smaller"): 1080p, where this browser can
// encode video. Without the button the member is told the limit and can only skip it.
if (typeof VideoEncoder !== 'undefined') {
  registerShrinkHandler(async (file) => {
    const { shrinkVideo, videoEncodingAvailable } = await import('./video')
    if (!(await videoEncodingAvailable())) return null
    const r = await shrinkVideo(file, '1080')
    return r.kind === 'smaller' ? r.file : null
  })
}
