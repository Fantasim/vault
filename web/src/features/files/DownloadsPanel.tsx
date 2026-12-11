import { Check, X } from 'lucide-react'
import { Button, Help, IconButton, Progress } from '@/components/ui'
import { formatBytes } from '@/components/format'
import { cancelDownload, useDownloadJobs } from '@/features/library/downloads'

/** "Downloading Summer 2026.zip · 1.9 of 4.8 GB · keep this tab open": floating glass at the top right. */
export function DownloadsPanel() {
  const jobs = useDownloadJobs((s) => s.jobs)
  const remove = useDownloadJobs((s) => s.remove)
  if (jobs.length === 0) return null
  return (
    <aside aria-label="Downloads" className="fixed top-3 right-3 z-[var(--z-panel)] flex w-[min(380px,calc(100vw-1.5rem))] flex-col gap-3 md:right-8">
      {jobs.map((j) => {
        const p = j.total > 0 ? Math.round((j.done / j.total) * 100) : 0
        return (
          <div key={j.id} className="v-float flex flex-col gap-3 rounded-panel p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="t-label min-w-0 flex-1 break-words">{j.state === 'running' ? `Downloading ${j.name}` : j.state === 'done' ? `${j.name} is ready` : j.name}</p>
              {j.state === 'running' ? (
                <Button variant="quiet" size="sm" onClick={() => cancelDownload(j.id)}>
                  Cancel
                </Button>
              ) : (
                <IconButton variant="quiet" size="phone" aria-label="Close" className="-mt-1 -mr-1" onClick={() => remove(j.id)}>
                  <X className="size-5" aria-hidden="true" />
                </IconButton>
              )}
            </div>
            {j.state === 'running' ? (
              <>
                <Progress value={p} label={`Downloading ${j.name}`} />
                <div className="t-small flex items-center justify-between gap-3 tabular-nums">
                  <span>
                    {formatBytes(j.done)} of {formatBytes(j.total)}
                  </span>
                  <span className="flex items-center gap-1 text-warn">
                    Keep this tab open
                    <Help label="About downloads" side="bottom">
                      <p>Several files or a folder arrive as one .zip. Each file is unlocked on this device as it downloads.</p>
                      <p>Downloads go straight through: Vault keeps no copy on its server.</p>
                    </Help>
                  </span>
                </div>
              </>
            ) : j.state === 'done' ? (
              <p className="t-small flex items-center gap-2 text-ok">
                <Check className="size-4" aria-hidden="true" /> Saved. {formatBytes(j.total)}
              </p>
            ) : (
              <p className="t-small text-danger">{j.message ?? 'The download stopped.'}</p>
            )}
          </div>
        )
      })}
    </aside>
  )
}
