import { Check, X } from 'lucide-react'
import { Button, ProgressBar } from '@/components/ui'
import { formatBytes } from '@/components/format'
import { cancelDownload, useDownloadJobs } from '@/features/library/downloads'

/** "Downloading Summer 2026.zip · 1.9 of 4.8 GB · keep this tab open" (docs/mockup D-Organize). */
export function DownloadsPanel() {
  const jobs = useDownloadJobs((s) => s.jobs)
  const remove = useDownloadJobs((s) => s.remove)
  if (jobs.length === 0) return null
  return (
    <aside aria-label="Downloads" className="fixed top-3 right-3 z-40 flex w-[min(380px,calc(100vw-1.5rem))] flex-col gap-3 md:right-8">
      {jobs.map((j) => {
        const p = j.total > 0 ? Math.round((j.done / j.total) * 100) : 0
        return (
          <div key={j.id} className="flex flex-col gap-2.5 rounded-panel border border-border-strong bg-raise p-4 shadow-float">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 font-semibold break-words">
                {j.state === 'running' ? `Downloading ${j.name}` : j.state === 'done' ? `${j.name} is ready` : j.name}
              </p>
              {j.state === 'running' ? (
                <Button variant="ghost" size="sm" onClick={() => cancelDownload(j.id)}>
                  Cancel
                </Button>
              ) : (
                <Button variant="ghost" size="sm" aria-label="Close" icon={<X className="size-4" aria-hidden="true" />} onClick={() => remove(j.id)} />
              )}
            </div>
            {j.state === 'running' ? (
              <>
                <ProgressBar value={p} label={`Downloading ${j.name}`} />
                <div className="flex justify-between text-small tabular-nums">
                  <span>
                    {formatBytes(j.done)} of {formatBytes(j.total)}
                  </span>
                  <span className="text-amber">Keep this tab open</span>
                </div>
                <p className="text-caption text-muted">Several files or a folder arrive as one .zip. Each file is unlocked on this device as it downloads. Downloads go straight through: Vault keeps no copy on its server.</p>
              </>
            ) : j.state === 'done' ? (
              <p className="flex items-center gap-2 text-small text-mint">
                <Check className="size-4" aria-hidden="true" /> Saved. {formatBytes(j.total)}
              </p>
            ) : (
              <p className="text-small text-danger">{j.message ?? 'The download stopped.'}</p>
            )}
          </div>
        )
      })}
    </aside>
  )
}
