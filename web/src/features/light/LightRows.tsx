import { Feather, Headphones } from 'lucide-react'
import { useMemo } from 'react'
import { Button, Progress, SettingRow, Switch } from '@/components/ui'
import { formatBytes } from '@/components/format'
import { useLibraryStore } from '@/features/library/store'
import { useIsPhone } from '@/lib/viewport'
import { useMe } from '@/lib/api'
import { useOnline } from '@/lib/state'
import { canMakeLight, makeLightFor, stopLight, useLight } from './engine'
import { useLessData } from './play'
import { needsLight } from './rules'

const ICON = { size: 24, 'aria-hidden': true } as const

const STOPPED = {
  full: 'Stopped: Vault is full. Ask Louis to make room.',
  'paused-account': 'Stopped: your account is paused.',
  offline: 'Stopped: no connection.',
} as const

/** Settings: the switch of this device, and making light copies of what is already in Vault (on a computer). */
export function LightRows() {
  const [less, setLess] = useLessData()
  const phone = useIsPhone()
  const online = useOnline()
  const files = useLibraryStore((s) => s.files)
  const { run, stopped, skip } = useLight()
  const serverMakes = !!useMe().data?.makes_light
  const { missing, ready, bytes } = useMemo(() => {
    const missing = needsLight(files.values(), skip, serverMakes)
    let ready = 0
    for (const f of files.values()) if (f.light && !f.deletedAt) ready++
    return { missing, ready, bytes: missing.reduce((n, f) => n + f.size, 0) }
  }, [files, skip, serverMakes])

  const sub = run
    ? `${run.done} of ${run.total}. Keep Vault open.`
    : stopped && missing.length
      ? STOPPED[stopped]
      : missing.length
        ? `${missing.length} to make${phone || !canMakeLight() ? ', from a computer' : ''}`
        : `All ${ready} ready`
  const tight = phone ? '!gap-3.5 !py-2.5' : undefined // like the phone's other rows
  return (
    <>
      <SettingRow
        inline
        icon={<Feather {...ICON} />}
        label="Use less data"
        sub="Lighter music and videos"
        className={tight}
        control={
          <Switch checked={less} onCheckedChange={setLess} className="min-h-11">
            <span className="sr-only">Use less data</span>
          </Switch>
        }
      />
      {missing.length || ready || run ? (
        <SettingRow
          className={tight}
          icon={<Headphones {...ICON} />}
          label="Light copies"
          sub={
            <>
              {sub}
              {run ? <Progress value={(run.done / Math.max(1, run.total)) * 100} label="Making light copies" className="mt-2 block" /> : null}
            </>
          }
          help={
            <>
              <p>A second, much smaller version of a song or video, locked like the original. It takes none of your space.</p>
              <p>New ones are made by themselves.{missing.length ? ` For the ${missing.length} already here, this device reads ${formatBytes(bytes)} once.` : ''}</p>
            </>
          }
          control={
            run ? (
              <Button variant="glass" aria-label="Stop making light copies" onClick={stopLight}>
                Stop
              </Button>
            ) : missing.length && !phone && canMakeLight() ? (
              <Button variant="glass" aria-label="Make the light copies" disabled={!online} onClick={() => makeLightFor(missing)}>
                Make them
              </Button>
            ) : undefined
          }
        />
      ) : null}
    </>
  )
}
