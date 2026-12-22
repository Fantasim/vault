import type { ActivityDay, ActivityEvent, ActivityKind, ActivitySummary, Device } from '@/lib/api'

export const DAY_MS = 86_400_000

/** The browser's offset from UTC in minutes, east positive (what the server's `tz` wants). */
export function tzMinutes(now = new Date()): number {
  return -now.getTimezoneOffset()
}

/** Days since 1 Jan 1970 at the browser's offset: the `day` of the server's summary. */
export function dayOf(ms: number, tz = tzMinutes()): number {
  return Math.floor((ms + tz * 60_000) / DAY_MS)
}

/** The first moment of a day, in Unix ms. */
export function dayStart(day: number, tz = tzMinutes()): number {
  return day * DAY_MS - tz * 60_000
}

/** 0 for Monday to 6 for Sunday (1 Jan 1970 was a Thursday). */
export function weekdayOf(day: number): number {
  return (((day + 3) % 7) + 7) % 7
}

export interface Cell {
  day: number
  /** Things done that day */
  n: number
  other: number
  alert: number
  /** 0 (nothing) to 4 (the most) */
  level: 0 | 1 | 2 | 3 | 4
}

/**
 * The calendar: `weeks` columns of seven days, Monday on top, the last column holding today. Days after today are
 * null. The shade of a day compares it with the busiest day shown (and at least 8 things, so one quiet week does not
 * paint itself dark).
 */
export function calendar(days: ActivityDay[], weeks: number, today: number): (Cell | null)[][] {
  const by = new Map(days.map((d) => [d.day, d]))
  const first = today - weekdayOf(today) - 7 * (weeks - 1)
  let top = 8
  for (let d = first; d <= today; d++) top = Math.max(top, by.get(d)?.n ?? 0)
  const out: (Cell | null)[][] = []
  for (let w = 0; w < weeks; w++) {
    const col: (Cell | null)[] = []
    for (let i = 0; i < 7; i++) {
      const day = first + w * 7 + i
      if (day > today) {
        col.push(null)
        continue
      }
      const d = by.get(day)
      const n = d?.n ?? 0
      const share = n / top
      col.push({ day, n, other: d?.other ?? 0, alert: d?.alert ?? 0, level: n === 0 ? 0 : share <= 0.15 ? 1 : share <= 0.4 ? 2 : share <= 0.7 ? 3 : 4 })
    }
    out.push(col)
  }
  return out
}

const DAY_LONG = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const DAY_LONG_YEAR = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const DAY_SHORT = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' })
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })

/** "Tuesday 8 December" (with the year when it is not this one); "Today" and "Yesterday" by name. */
export function dayName(day: number, today: number): string {
  if (day === today) return 'Today'
  if (day === today - 1) return 'Yesterday'
  const d = new Date(day * DAY_MS)
  return (d.getUTCFullYear() === new Date(today * DAY_MS).getUTCFullYear() ? DAY_LONG : DAY_LONG_YEAR).format(d)
}
/** "Tue 8 Dec" */
export const dayShort = (day: number) => DAY_SHORT.format(new Date(day * DAY_MS))
/** "8 Dec" */
export const dayMonth = (day: number) => DAY_MONTH.format(new Date(day * DAY_MS))
export const monthOf = (day: number) => MONTH.format(new Date(day * DAY_MS))
export const monthIndex = (day: number) => new Date(day * DAY_MS).getUTCMonth()
/** "23:41" */
export const clockAt = (ms: number) => CLOCK.format(new Date(ms))

const things = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'thing' : 'things'} done`

/** What a day says under the pointer, line by line. */
export function dayLines(c: Cell): { text: string; gold?: boolean }[] {
  if (c.n === 0) return [{ text: 'Nothing done' }]
  const out: { text: string; gold?: boolean }[] = [{ text: things(c.n) }]
  const known = c.other - c.alert
  if (known > 0) out.push({ text: `${known.toLocaleString('en-GB')} not from this device` })
  if (c.alert > 0) out.push({ text: `${c.alert.toLocaleString('en-GB')} to check: a new device or a wrong password`, gold: true })
  return out
}

export interface Verdict {
  tone: 'ok' | 'alert'
  title: string
  detail: string
  /** The devices "It was me" would confirm */
  unknown: Device[]
  /** Wrong passwords not seen yet */
  failed: boolean
}

/** The one line on top: is there anything the member has not confirmed? A new device comes before wrong passwords. */
export function verdict(s: ActivitySummary, today: number): Verdict {
  const unknown = s.devices.filter((d) => !d.known && !d.this_device)
  const failed = s.failed !== null
  if (unknown.length > 0) {
    const d = unknown[0]!
    return {
      tone: 'alert',
      title: unknown.length === 1 ? 'A new device signed in' : `${unknown.length} new devices signed in`,
      detail: `${dayName(dayOf(d.first_seen), today)} · ${d.label}`,
      unknown,
      failed,
    }
  }
  if (s.failed) {
    return {
      tone: 'alert',
      title: s.failed.n === 1 ? 'A wrong password was tried' : `${s.failed.n} wrong passwords were tried`,
      detail: `${dayName(dayOf(s.failed.last_at), today)} · ${s.failed.device}`,
      unknown,
      failed,
    }
  }
  return { tone: 'ok', title: 'Only your devices', detail: 'Nothing to check', unknown, failed }
}

/** How many things wait for "It was me": the dot on the More row. */
export function toCheck(s: ActivitySummary | undefined): number {
  if (!s) return 0
  return s.devices.filter((d) => !d.known && !d.this_device).length + (s.failed ? 1 : 0)
}

const files = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'file' : 'files'}`
const times = (n: number, one: string) => (n === 1 ? one : `${one} ${n} times`)

/** What a line says, and what its icon explains under the pointer. */
export const KIND: Record<ActivityKind, { title: (n: number) => string; about: string }> = {
  signin: { title: (n) => times(n, 'Signed in'), about: 'A device got in with your password, or with a code shown on one of your devices.' },
  signin_failed: {
    title: (n) => (n === 1 ? 'Wrong password' : `${n} wrong passwords`),
    about: 'Someone typed your name with a wrong password. They did not get in.',
  },
  password: { title: () => 'Password changed', about: 'Every other device was signed out when the password changed.' },
  added: { title: (n) => `${files(n)} added`, about: 'Locked on the device, then sent here.' },
  opened: { title: (n) => `${files(n)} opened`, about: 'Shown in the page, or its start read for its title or picture. Not saved on the device.' },
  downloaded: { title: (n) => `${files(n)} downloaded`, about: 'Saved on the device, unlocked.' },
  deleted: { title: (n) => `${n === 1 ? '1 thing' : `${n} things`} moved to Recently deleted`, about: 'They can be put back for 12 hours.' },
  restored: { title: (n) => `${n === 1 ? '1 thing' : `${n} things`} put back`, about: 'Taken out of Recently deleted.' },
  purged: { title: () => 'Deleted for good', about: 'Recently deleted was emptied, or things in it were deleted for good.' },
  share_made: { title: (n) => times(n, 'Shared link made'), about: 'Anyone with that link can read what it shares, until you stop it.' },
  share_stopped: { title: (n) => times(n, 'Shared link stopped'), about: 'The link no longer opens anything.' },
  share_opened: { title: (n) => times(n, 'Shared link opened'), about: 'Someone with one of your links opened it. They have no account.' },
  unlocked: { title: (n) => times(n, 'Folder unlocked'), about: 'The server can open the files in it, until you lock it again.' },
  locked: { title: (n) => times(n, 'Folder locked'), about: 'Only you can open the files in it again.' },
}

/** The names of a line's files as this device knows them: "a.pdf, b.jpg and 12 more". A file that is gone has no name any more. */
export function fileWords(e: ActivityEvent, name: (id: string) => string | undefined): string {
  if (e.files.length === 0) return ''
  const names = e.files.map(name).filter((n): n is string => !!n)
  const shown = names.slice(0, 3)
  const rest = Math.max(e.n, e.files.length) - shown.length
  if (shown.length === 0) return ''
  return rest > 0 ? `${shown.join(', ')} and ${rest.toLocaleString('en-GB')} more` : shown.join(', ')
}
