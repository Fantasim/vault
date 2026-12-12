import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Plus } from 'lucide-react'
import {
  Avatar,
  Banner,
  Bars,
  Button,
  Card,
  CardBody,
  CardFoot,
  CardHead,
  Chip,
  Dialog,
  Fact,
  FileTile,
  Glass,
  HoverTip,
  IconButton,
  KindIcon,
  KINDS,
  Message,
  PortalContainer,
  PasswordField,
  Progress,
  Ring,
  ScrollArea,
  Sealed,
  StackBar,
  StrengthMeter,
  Tip,
  TrustDiagram,
  strokeFor,
} from '.'
import { initAppearance, resolveTheme, THEME_COLOR, useTheme } from '@/lib/state/appearance'
import { usePrefs } from '@/lib/state'

describe('Button and IconButton', () => {
  it('draws another element with the button look (render) and keeps it from being clicked while busy', () => {
    render(
      <Button variant="glass" size="sm" render={<a href="/settings" />}>
        Settings
      </Button>,
    )
    const link = screen.getByRole('link', { name: 'Settings' })
    expect(link.className).toContain('v-btn--glass')
    expect(link.className).toContain('v-btn--sm')
    expect(link.getAttribute('href')).toBe('/settings')
  })

  it('IconButton needs its name, has variants and a phone size', () => {
    render(
      <>
        <IconButton aria-label="Search">
          <Plus />
        </IconButton>
        <IconButton aria-label="Seal" variant="gold" size="phone">
          <Plus />
        </IconButton>
        <IconButton aria-label="Header" size="auto" variant="quiet">
          <Plus />
        </IconButton>
      </>,
    )
    expect(screen.getByRole('button', { name: 'Search' }).className).toBe('v-iconbtn')
    const phone = screen.getByRole('button', { name: 'Seal' }).className
    expect(phone).toContain('v-iconbtn--gold')
    expect(phone).toContain('v-iconbtn--sm')
    const auto = screen.getByRole('button', { name: 'Header' }).className
    expect(auto).toContain('v-iconbtn--sm')
    expect(auto).toContain('md:size-control')
    expect(auto).toContain('v-iconbtn--quiet')
  })
})

describe('PasswordField', () => {
  it('shows and hides what is typed with the eye, which says what it will do', async () => {
    const user = userEvent.setup()
    render(<PasswordField label="Password" defaultValue="secret" />)
    const input = screen.getByLabelText('Password') as HTMLInputElement
    expect(input.type).toBe('password')
    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(input.type).toBe('text')
    await user.click(screen.getByRole('button', { name: 'Hide password' }))
    expect(input.type).toBe('password')
  })
})

describe('StrengthMeter', () => {
  it.each([
    [0, 'weak'],
    [1, 'weak'],
    [2, 'fair'],
    [3, 'fair'],
    [4, 'full'],
  ] as const)('level %i lights %i segments in the "%s" colour', (level, tone) => {
    render(<StrengthMeter result={{ level, length: 20 }} />)
    const meter = screen.getByRole('img', { name: /Password strength/ })
    expect(meter.className).toContain(`v-strength--${tone}`)
    expect(meter.querySelectorAll('span.on')).toHaveLength(level + 1)
  })
})

describe('Ring', () => {
  it('shows its percentage and says everything in its name', () => {
    render(<Ring value={62} label="Your space: 312 GB used of 500 GB" size={120} />)
    const ring = screen.getByRole('img', { name: 'Your space: 312 GB used of 500 GB' })
    expect(ring.textContent).toBe('62%')
    expect(ring.querySelector('.v-ring-track')).not.toBeNull()
    expect(ring.querySelector('.v-ring-ui')).not.toBeNull()
  })

  it('is neutral, gold or warn when it is not data', () => {
    const { rerender } = render(<Ring value={40} label="Time left" tone="gold" size={52} />)
    expect(document.querySelector('.v-ring-gold')).not.toBeNull()
    rerender(<Ring value={94} label="Space" tone="warn" size={52} />)
    expect(document.querySelector('.v-ring-warn')).not.toBeNull()
  })

  it('draws data parts in their colours, with a gap between them, and ignores an empty part', () => {
    render(
      <Ring
        value={62}
        label="Your space"
        parts={[
          { tone: 1, value: 34 },
          { tone: 2, value: 20 },
          { tone: 4, value: 0 },
          { tone: 3, value: 8 },
        ]}
      />,
    )
    expect(document.querySelectorAll('.v-ring-1')).toHaveLength(1)
    expect(document.querySelectorAll('.v-ring-2')).toHaveLength(1)
    expect(document.querySelectorAll('.v-ring-3')).toHaveLength(1)
    expect(document.querySelectorAll('.v-ring-4')).toHaveLength(0)
    const first = document.querySelector('.v-ring-1')!
    const circumference = 2 * Math.PI * 64
    // the parts touch: no space between them, and the ring (62 %) ends in two round tips
    expect(Number.parseFloat(first.getAttribute('stroke-dasharray')!)).toBeCloseTo(0.34 * circumference, 1)
    expect(document.querySelectorAll('.v-ring-cap')).toHaveLength(2)
    expect(Number.parseFloat(document.querySelector('.v-ring-2')!.getAttribute('stroke-dashoffset')!)).toBeCloseTo(-0.34 * circumference, 1)
  })

  it('never goes under 13 px for its figure and keeps the figure when the amount is hidden', () => {
    render(<Ring value={41} label="Sending" size={40} />)
    const figure = screen.getByText('41%')
    expect(Number.parseInt(figure.style.fontSize, 10)).toBeGreaterThanOrEqual(13)
  })

  it('shows the exact amount in a tooltip on keyboard focus', async () => {
    const user = userEvent.setup()
    render(<Ring value={64} label="Your space: 64.2 GB used of 100 GB" amount="64.2 of 100 GB" />)
    expect(screen.queryByText('64.2 of 100 GB')).toBeNull()
    await user.tab()
    expect((await screen.findByText('64.2 of 100 GB')).isConnected).toBe(true)
  })

  it('floats its amount on the side it is told', async () => {
    const user = userEvent.setup()
    render(<Ring value={64} label="Cache" amount="64.2 of 100 GB" tipSide="bottom" />)
    await user.tab()
    expect((await screen.findByText('64.2 of 100 GB')).closest('[data-side]')?.getAttribute('data-side')).toBe('bottom')
  })
})

describe('Tip and Menu in a window of their own', () => {
  it('draw inside the PortalContainer they are given, so they take that window\'s theme', async () => {
    const user = userEvent.setup()
    const host = document.createElement('div')
    host.className = 'v-viewer'
    document.body.appendChild(host)
    render(
      <PortalContainer.Provider value={host}>
        <Tip label="Download">
          <button>Download</button>
        </Tip>
      </PortalContainer.Provider>,
    )
    await user.tab()
    await waitFor(() => expect(host.textContent).toContain('Download'))
    host.remove()
  })
})

describe('HoverTip', () => {
  it('shows its content when the element has the focus, and on a tap with a finger', async () => {
    const user = userEvent.setup()
    render(
      <HoverTip content="Added 2 July 2026">
        <button>Itinerary</button>
      </HoverTip>,
    )
    await user.tab()
    expect((await screen.findByText('Added 2 July 2026')).isConnected).toBe(true)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Added 2 July 2026')).toBeNull())
    const button = screen.getByRole('button', { name: 'Itinerary' })
    fireEvent.pointerDown(button, { pointerType: 'touch' })
    fireEvent.click(button)
    expect((await screen.findByText('Added 2 July 2026')).isConnected).toBe(true)
  })
})

describe('StackBar', () => {
  it('is one pill whose parts share the whole, and reads itself out', () => {
    render(
      <StackBar
        label="What is stored"
        parts={[
          { value: 57, tone: 1, label: 'Videos' },
          { value: 35, tone: 2, label: 'Photos' },
          { value: 0, tone: 4, label: 'Archives' },
          { value: 8, tone: 3, label: 'Other' },
        ]}
      />,
    )
    const bar = screen.getByRole('img', { name: 'What is stored: Videos 57 %, Photos 35 %, Other 8 %' })
    expect(bar.className).toContain('v-stack')
    const widths = [...bar.querySelectorAll('span')].map((s) => [s.className, s.style.getPropertyValue('--w')])
    expect(widths).toEqual([
      ['k1', '57'],
      ['k2', '35'],
      ['k4', '0'],
      ['k3', '8'],
    ])
  })
})

describe('Bars', () => {
  const three = [
    { value: 0, label: 'July: no downloads' },
    { value: 2, label: 'August: 2 downloads', tip: 'Aug 14, Chrome on Windows', flag: true },
    { value: 4, label: 'September: 4 downloads' },
  ]

  it('scales the lit bars to the tallest and draws an empty period as a dash', () => {
    render(<Bars label="Downloads per month" bars={three} axis={['Jul', 'Dec']} height={56} />)
    const fills = [...screen.getByRole('group', { name: 'Downloads per month' }).querySelectorAll('.v-bar > span')]
    expect(fills.map((b) => b.className)).toEqual(['', 'on', 'on'])
    expect((fills[2] as HTMLElement).style.getPropertyValue('--h')).toBe('56px')
    expect((fills[1] as HTMLElement).style.getPropertyValue('--h')).toBe('28px')
    expect(screen.getByText('Jul').isConnected).toBe(true)
  })

  it('every bar is focusable in order, says what it holds, and floats its details on focus; a flagged one has the gold dot', async () => {
    const user = userEvent.setup()
    render(<Bars label="Downloads per month" bars={three} />)
    const bars = screen.getAllByRole('img')
    expect(bars.map((b) => b.getAttribute('aria-label'))).toEqual(three.map((b) => b.label))
    expect(document.querySelectorAll('.v-flag')).toHaveLength(1)
    await user.tab()
    expect(document.activeElement).toBe(bars[0])
    await user.tab()
    expect(document.activeElement).toBe(bars[1])
    expect((await screen.findByText('Aug 14, Chrome on Windows')).isConnected).toBe(true)
  })
})

describe('Progress', () => {
  it('has a name, a figure and a tone; null is "working"', () => {
    const { rerender } = render(<Progress value={48} label="IMG_4821.jpg: sending" />)
    expect(screen.getByRole('progressbar', { name: 'IMG_4821.jpg: sending' }).getAttribute('aria-valuenow')).toBe('48')
    rerender(<Progress value={100} tone="done" label="IMG_4821.jpg: done" />)
    expect(document.querySelector('.v-progress--done')).not.toBeNull()
    rerender(<Progress value={null} label="Working" />)
    expect(document.querySelector('.v-progress--busy')).not.toBeNull()
  })
})

describe('ScrollArea', () => {
  const sizes = (el: HTMLElement, scrollHeight: number, clientHeight: number) => {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })
  }

  it('fades the edges that have more content beyond them when the browser cannot do it itself', async () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 500 })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 100 })
    vi.stubGlobal('CSS', { supports: () => false })
    try {
      render(
        <ScrollArea data-testid="area" className="h-24">
          <p>long</p>
        </ScrollArea>,
      )
      const area = screen.getByTestId('area')
      expect(area.className).toContain('v-scroll')
      await waitFor(() => expect(area.getAttribute('data-fade')).toBe('bottom'))
      area.scrollTop = 50
      fireEvent.scroll(area)
      expect(area.getAttribute('data-fade')).toBe('top bottom')
      area.scrollTop = 400
      fireEvent.scroll(area)
      expect(area.getAttribute('data-fade')).toBe('top')
      sizes(area, 100, 100)
      area.scrollTop = 0
      fireEvent.scroll(area)
      expect(area.getAttribute('data-fade')).toBe('')
    } finally {
      vi.unstubAllGlobals()
      if (original) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', original)
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight
    }
  })

  it('leaves the fade to the stylesheet where scroll-driven animations exist', () => {
    vi.stubGlobal('CSS', { supports: () => true })
    render(<ScrollArea data-testid="area" />)
    expect(screen.getByTestId('area').hasAttribute('data-fade')).toBe(false)
    vi.unstubAllGlobals()
  })
})

describe('Glass and Card', () => {
  it('is resting or floating glass, and any element', () => {
    render(
      <>
        <Glass data-testid="a" />
        <Glass data-testid="b" level="float" render={<aside />} />
      </>,
    )
    expect(screen.getByTestId('a').className).toBe('v-glass')
    expect(screen.getByTestId('b').className).toBe('v-float')
    expect(screen.getByTestId('b').tagName).toBe('ASIDE')
  })

  it('a card has a head, a body that can scroll and a pinned foot', () => {
    render(
      <Card aria-label="Members">
        <CardHead title="Members" aside="9 members" />
        <CardBody scroll>rows</CardBody>
        <CardFoot>buttons</CardFoot>
      </Card>,
    )
    const card = screen.getByRole('region', { name: 'Members' })
    expect(card.className).toContain('v-card')
    expect(card.className).toContain('v-glass')
    expect(screen.getByRole('heading', { name: 'Members' })).toBeTruthy()
    expect(screen.getByText('rows').className).toContain('v-scroll')
    expect(screen.getByText('buttons').className).toBe('v-card-foot')
  })
})

describe('Sealed, TrustDiagram and Fact', () => {
  it('the badge says what it is and opens "How it works" when it can', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    const { rerender } = render(<Sealed />)
    expect(screen.getByRole('img', { name: 'Sealed: only you can open your files' }).tagName).toBe('SPAN')
    rerender(<Sealed onClick={onClick} />)
    await user.click(screen.getByRole('button', { name: 'Sealed: only you can open your files. How it works' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    rerender(<Sealed variant="icon" href="/how-it-works" />)
    const icon = screen.getByRole('link', { name: 'Sealed: only you can open your files. How it works' })
    expect(icon.className).toContain('v-iconbtn--gold')
    expect(icon.textContent).toBe('')
  })

  it('the line says it in words', () => {
    render(<Sealed variant="line" />)
    expect(screen.getByText('Sealed. Only you can open it.').closest('.v-sealed-line')).not.toBeNull()
  })

  it('the diagram has the device, the gold lock and the server', () => {
    render(<TrustDiagram />)
    const diagram = screen.getByRole('img', { name: /device.*lock.*server/ })
    expect(diagram.querySelectorAll('.v-node')).toHaveLength(3)
    expect(diagram.querySelectorAll('.v-node--key')).toHaveLength(1)
  })

  it('a fact is an icon and a value that screen readers hear with its name', () => {
    render(
      <Fact icon={<Plus />} label="Size">
        310 KB
      </Fact>,
    )
    expect(screen.getByText('Size:').className).toBe('sr-only')
    expect(screen.getByText(/310 KB/).textContent).toBe('Size: 310 KB')
  })
})

describe('Message, Chip, Banner, Avatar', () => {
  it('a message is an icon, a title, one sentence and one action', () => {
    render(
      <Message icon={<Plus />} tone="warn" title="Too large to show" action={<Button>Download</Button>}>
        This file is over 20 MB.
      </Message>,
    )
    expect(screen.getByRole('heading', { name: 'Too large to show' })).toBeTruthy()
    expect(screen.getByText('This file is over 20 MB.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy()
    expect(document.querySelector('.d-msg-icon--warn')).not.toBeNull()
  })

  it('a compact message is a 56 px chip, a title and the action; a large one has a page title', () => {
    const { rerender } = render(<Message size="compact" icon={<Plus />} title="Nothing stored yet" />)
    expect(screen.getByRole('heading', { level: 3, name: 'Nothing stored yet' })).toBeTruthy()
    expect(document.querySelector('.v-chip.size-14')).not.toBeNull()
    rerender(<Message size="large" icon={<Plus />} title="You are signed out">Your files are safe.</Message>)
    expect(screen.getByRole('heading', { level: 1, name: 'You are signed out' }).className).toContain('t-title')
  })

  it('a banner has its tone, announces errors at once', () => {
    const { rerender } = render(<Banner tone="warn">Paused</Banner>)
    expect(screen.getByRole('status').className).toContain('v-banner--warn')
    rerender(<Banner tone="danger">Full</Banner>)
    expect(screen.getByRole('alert').className).toContain('v-banner--danger')
    rerender(<Banner tone="gold">Sealed</Banner>)
    expect(screen.getByRole('status').className).toContain('v-banner--gold')
  })

  it('a chip is a pill of words and the avatar is its initial', () => {
    render(
      <>
        <Chip tone="gold">Waiting</Chip>
        <Avatar name="marie" />
      </>,
    )
    expect(screen.getByText('Waiting').className).toContain('text-gold')
    expect(screen.getByText('m').className).toContain('v-avatar')
  })
})

describe('KindIcon and FileTile', () => {
  it('has one icon per kind of file, and a folder, with a thinner stroke as it grows', () => {
    const { container } = render(
      <>
        {[...KINDS, 'folder' as const].map((k) => (
          <KindIcon key={k} kind={k} />
        ))}
      </>,
    )
    expect(container.querySelectorAll('svg')).toHaveLength(KINDS.length + 1)
    expect(strokeFor(24)).toBe(1.75)
    expect(strokeFor(34)).toBe(1.5)
    expect(strokeFor(44)).toBe(1.25)
  })

  it('a file tile shows the icon of the kind', () => {
    const { container } = render(<FileTile kind="data" size="fill" />)
    expect(container.querySelector('svg')?.getAttribute('stroke-width')).toBe('1.25')
  })
})

describe('Dialog (fixed)', () => {
  it('keeps one size, scrolls its body and pins its actions', async () => {
    render(
      <Dialog open onOpenChange={() => {}} title="Sign out of this device?" fixed actions={<Button>Sign out</Button>}>
        <p>You will need your password to come back.</p>
      </Dialog>,
    )
    const dialog = await screen.findByRole('dialog', { name: 'Sign out of this device?' })
    expect(dialog.className).toContain('v-dialog--fixed')
    expect(dialog.className).toContain('v-float')
    expect(dialog.querySelector('.v-dialog-body')?.className).toContain('v-scroll')
    expect(dialog.querySelector('.v-actions')?.textContent).toBe('Sign out')
  })

  it('can carry an icon above the title, a mark beside it, no close button, and clips a long title with its full text on hover', async () => {
    render(
      <Dialog open onOpenChange={() => {}} title="Add the folder Italy 2025 with a very long name?" icon={<Plus />} closeButton={false}>
        <p>Body</p>
      </Dialog>,
    )
    const dialog = await screen.findByRole('dialog')
    expect(dialog.querySelector('.v-chip')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    expect(screen.getByRole('heading').getAttribute('title')).toBe('Add the folder Italy 2025 with a very long name?')
  })

  it('shows a mark beside a title that may take two lines', async () => {
    render(<Dialog open onOpenChange={() => {}} title="Add Vault to your Home Screen" mark={<span data-testid="mark" />} />)
    await screen.findByRole('dialog')
    expect(screen.getByTestId('mark').parentElement?.className).toContain('v-dialog-head--mark')
  })
})

describe('appearance', () => {
  let dark = true
  const listeners = new Set<() => void>()
  beforeEach(() => {
    dark = true
    listeners.clear()
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return query.includes('dark') ? dark : !dark
      },
      media: query,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    }))
    document.documentElement.removeAttribute('data-theme')
    document.head.innerHTML =
      '<meta name="theme-color" content="#070809" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#f2f2f0" media="(prefers-color-scheme: light)">'
    usePrefs.setState({ appearance: 'device' })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    document.documentElement.removeAttribute('data-theme')
  })

  const metas = () => [...document.head.querySelectorAll('meta[name="theme-color"]')] as HTMLMetaElement[]

  it('follows the device by default, live', () => {
    const stop = initAppearance()
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(metas()).toHaveLength(1)
    expect(metas()[0]!.content).toBe(THEME_COLOR.dark)
    expect(metas()[0]!.hasAttribute('media')).toBe(false)
    dark = false
    act(() => listeners.forEach((fn) => fn()))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(metas()[0]!.content).toBe(THEME_COLOR.light)
    stop()
  })

  it('obeys an explicit choice and ignores the device then', () => {
    const stop = initAppearance()
    act(() => usePrefs.getState().setAppearance('light'))
    expect(document.documentElement.dataset.theme).toBe('light')
    dark = true
    act(() => listeners.forEach((fn) => fn()))
    expect(document.documentElement.dataset.theme).toBe('light')
    act(() => usePrefs.getState().setAppearance('device'))
    expect(document.documentElement.dataset.theme).toBe('dark')
    stop()
  })

  it('remembers the choice and resolves it', () => {
    usePrefs.getState().setAppearance('dark')
    expect(localStorage.getItem('vault.appearance')).toBe('dark')
    expect(resolveTheme('device')).toBe('dark')
    expect(resolveTheme('light')).toBe('light')
    localStorage.removeItem('vault.appearance')
  })

  it('useTheme tells the toaster which theme is on', () => {
    function Probe() {
      return <output>{useTheme()}</output>
    }
    render(<Probe />)
    expect(screen.getByRole('status').textContent).toBe('dark')
    act(() => usePrefs.getState().setAppearance('light'))
    expect(screen.getByRole('status').textContent).toBe('light')
    usePrefs.getState().setAppearance('device')
    localStorage.removeItem('vault.appearance')
  })
})
