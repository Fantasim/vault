import { AlignLeft, Check, Clock, Cloud, Database, Image, LayoutGrid, Server, User, X, type LucideIcon } from 'lucide-react'
import { Glass } from '@/components/ui'
import { cn } from '@/components/ui/cn'

type Who = 'you' | 'louis' | 'host'

/**
 * Who can see what, from docs/PROTOCOL.md section 1: the server holds sealed pieces, and knows member names, sizes,
 * dates, each file's extension and kind, and when files are read. The hosting company only holds sealed pieces
 * under random keys (section 5), so it cannot tell whose they are.
 */
const ROWS: { icon: LucideIcon; label: string; sees: Record<Who, boolean> }[] = [
  { icon: Image, label: 'Your photos and files', sees: { you: true, louis: false, host: false } },
  { icon: AlignLeft, label: 'File names', sees: { you: true, louis: false, host: false } },
  { icon: Database, label: 'How much space you use', sees: { you: true, louis: true, host: false } },
  { icon: LayoutGrid, label: 'What kind of file it is', sees: { you: true, louis: true, host: false } },
  { icon: Clock, label: 'When you signed in', sees: { you: true, louis: true, host: false } },
]

const COLUMNS: { who: Who; icon: LucideIcon; label: string; sub?: string }[] = [
  { who: 'you', icon: User, label: 'You' },
  { who: 'louis', icon: Server, label: 'Louis', sub: 'who runs Vault' },
  { who: 'host', icon: Cloud, label: 'Hosting company', sub: 'keeps the sealed boxes' },
]

function Mark({ yes, label }: { yes: boolean; label?: string }) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('v-chip mx-auto', !yes && 'border border-hairline-strong bg-transparent text-text-muted')}
    >
      {yes ? <Check size={22} strokeWidth={2.25} /> : <X size={22} />}
    </span>
  )
}

export function WhoCanSee() {
  return (
    <Glass className="v-panel flex flex-col gap-4 p-5 md:p-[30px]">
      <h2 className="t-heading">Who can see what</h2>
      <table className="w-full table-fixed border-collapse">
        <caption className="sr-only">Who can see what</caption>
        <colgroup>
          <col className="w-[34%] md:w-[34%]" />
          <col />
          <col />
          <col />
        </colgroup>
        <thead>
          <tr className="border-b border-hairline-strong align-bottom">
            <td className="pb-4" />
            {COLUMNS.map((c) => (
              <th key={c.who} scope="col" className="px-1 pb-4 align-bottom font-normal">
                <span className="flex flex-col items-center gap-1.5 text-center">
                  <span aria-hidden="true" className="v-node size-10 md:size-[52px]">
                    <c.icon size={22} />
                  </span>
                  <span className="t-label">{c.label}</span>
                  {c.sub ? <span className="t-small text-text-muted max-md:sr-only">{c.sub}</span> : null}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.label} className="min-h-16 border-b border-hairline last:border-b-0">
              <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                <span className="flex items-center gap-3.5">
                  <span aria-hidden="true" className="v-chip shrink-0 max-md:hidden">
                    <r.icon size={22} />
                  </span>
                  <span className="t-label">{r.label}</span>
                </span>
              </th>
              {COLUMNS.map((c) => (
                <td key={c.who} className="h-16 py-1.5 text-center">
                  <Mark yes={r.sees[c.who]} label={r.sees[c.who] ? 'Can see' : 'Cannot see'} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex gap-7">
        <span className="v-fact t-small">
          <Mark yes />
          Can see
        </span>
        <span className="v-fact t-small">
          <Mark yes={false} />
          Cannot see
        </span>
      </div>
    </Glass>
  )
}
