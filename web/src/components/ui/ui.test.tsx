import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Button, Dialog, Help, Menu, RadioCards, Segmented, SettingGroup, SettingRow, SpaceMeter, StrengthMeter, TextField } from '.'
import { extOf, kindForExt } from './kinds'

describe('Button', () => {
  it('is disabled and busy while loading', () => {
    render(<Button loading>Save</Button>)
    const b = screen.getByRole('button', { name: 'Save' })
    expect((b as HTMLButtonElement).disabled).toBe(true)
    expect(b.getAttribute('aria-busy')).toBe('true')
  })
})

describe('TextField', () => {
  it('ties label, hint and error to the input', () => {
    render(<TextField label="Your name" hint="3 to 24" error="Taken" defaultValue="x" />)
    const input = screen.getByLabelText('Your name')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const described = input.getAttribute('aria-describedby') ?? ''
    expect(described.split(' ').length).toBe(2)
    expect(screen.getByRole('alert').textContent).toContain('Taken')
  })
})

describe('StrengthMeter', () => {
  const labels = ['Too weak', 'Weak', 'Fair', 'Strong', 'Very strong'] as const
  it.each(labels.map((l, i) => [i, l] as const))('level %i reads "%s"', (level, label) => {
    render(<StrengthMeter result={{ level: level as 0 | 1 | 2 | 3 | 4, length: 12 }} />)
    expect(screen.getByRole('status').textContent).toContain(label)
    expect(screen.getByRole('status').textContent).toContain('12 characters')
  })
  it('says nothing before anything is typed', () => {
    render(<StrengthMeter result={null} />)
    expect(screen.getByRole('status').textContent).toBe('')
  })
})

describe('SpaceMeter', () => {
  it('is neutral, turns amber from 90 % and red at 100 %', () => {
    const { rerender } = render(<SpaceMeter used={50} total={100} />)
    expect(document.querySelector('.v-progress')).not.toBeNull()
    expect(document.querySelector('.v-progress--warn')).toBeNull()
    rerender(<SpaceMeter used={94} total={100} />)
    expect(document.querySelector('.v-progress--warn')).not.toBeNull()
    rerender(<SpaceMeter used={100} total={100} />)
    expect(document.querySelector('.v-progress--danger')).not.toBeNull()
  })
})

describe('Dialog', () => {
  function Host({ onClose }: { onClose?: () => void }) {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>Open it</button>
        <button>Behind</button>
        <Dialog
          open={open}
          onOpenChange={(o) => {
            setOpen(o)
            if (!o) onClose?.()
          }}
          title="Delete 2 items?"
          description="They stay in Recently deleted for 12 hours."
          actions={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="danger">Delete</Button>
            </>
          }
        />
      </>
    )
  }

  it('opens with a title, traps focus and closes on Escape', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<Host onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    const dlg = await screen.findByRole('dialog', { name: 'Delete 2 items?' })
    expect(dlg.textContent).toContain('They stay in Recently deleted')
    // Tabbing around never reaches the page behind the dialog.
    const behind = screen.getByRole('button', { name: 'Behind', hidden: true })
    for (let i = 0; i < 8; i++) {
      await user.tab()
      expect(document.activeElement).not.toBe(behind)
    }
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onClose).toHaveBeenCalled()
  })

  it('closes with its Close button', async () => {
    const user = userEvent.setup()
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    await user.click(await screen.findByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('Menu', () => {
  it('opens from the keyboard, moves with arrows and selects with Enter', async () => {
    const user = userEvent.setup()
    const onRename = vi.fn()
    const onDelete = vi.fn()
    render(
      <Menu
        label="File actions"
        trigger={<button>More</button>}
        items={[
          { label: 'Download', onSelect: () => {} },
          { label: 'Rename', onSelect: onRename },
          { type: 'separator' },
          { label: 'Delete', tone: 'danger', onSelect: onDelete },
        ]}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'More' })
    trigger.focus()
    await user.keyboard('{Enter}')
    const menu = await screen.findByRole('menu')
    expect(menu.isConnected).toBe(true)
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Download', 'Rename', 'Delete'])
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onRename).toHaveBeenCalledTimes(1)
    expect(onDelete).not.toHaveBeenCalled()
  })
})

describe('Segmented and RadioCards', () => {
  it('Segmented changes with arrow keys', async () => {
    const user = userEvent.setup()
    function Host() {
      const [v, setV] = useState<'MB' | 'GB' | 'TB'>('GB')
      return (
        <>
          <Segmented
            aria-label="Unit"
            value={v}
            onValueChange={setV}
            options={[
              { value: 'MB', label: 'MB' },
              { value: 'GB', label: 'GB' },
              { value: 'TB', label: 'TB' },
            ]}
          />
          <output>{v}</output>
        </>
      )
    }
    render(<Host />)
    const group = screen.getByRole('radiogroup', { name: 'Unit' })
    expect(group.isConnected).toBe(true)
    const gb = screen.getByRole('radio', { name: 'GB' })
    expect(gb.getAttribute('aria-checked')).toBe('true')
    gb.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'TB' }).getAttribute('aria-checked')).toBe('true')
  })

  it('RadioCards shows one choice and reports clicks', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <RadioCards
        aria-label="When adding"
        value="ask"
        onValueChange={onChange}
        options={[
          { value: 'ask', label: 'Ask each time' },
          { value: 'keep', label: 'Always keep originals' },
        ]}
      />,
    )
    expect(screen.getByRole('radio', { name: 'Ask each time' }).getAttribute('aria-checked')).toBe('true')
    await user.click(screen.getByText('Always keep originals'))
    expect(onChange).toHaveBeenCalledWith('keep')
  })
})

describe('kinds', () => {
  it('maps extensions to kinds', () => {
    expect(kindForExt('HEIC')).toBe('photo')
    expect(kindForExt('.mov')).toBe('video')
    expect(kindForExt('flac')).toBe('music')
    expect(kindForExt('pdf')).toBe('pdf')
    expect(kindForExt('md')).toBe('text')
    expect(kindForExt('csv')).toBe('data')
    expect(kindForExt('go')).toBe('code')
    expect(kindForExt('zip')).toBe('archive')
    expect(kindForExt('docx')).toBe('other')
    expect(kindForExt('')).toBe('other')
  })
  it('reads the extension of a name', () => {
    expect(extOf('IMG_4821.JPG')).toBe('jpg')
    expect(extOf('archive.tar.gz')).toBe('gz')
    expect(extOf('Makefile')).toBe('')
    expect(extOf('weird.this-is-too-long-an-extension')).toBe('')
  })
})

describe('Help', () => {
  it('opens the explanation from the (i) button and closes with Escape', async () => {
    const user = userEvent.setup()
    render(<Help label="About the cache">Locked pieces only.</Help>)
    const btn = screen.getByRole('button', { name: 'About the cache' })
    expect(screen.queryByText('Locked pieces only.')).toBeNull()
    await user.click(btn)
    expect((await screen.findByText('Locked pieces only.')).isConnected).toBe(true)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Locked pieces only.')).toBeNull())
  })
})

describe('SettingGroup and SettingRow', () => {
  it('shows the title, a quiet line and the control; a clickable row is one button', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(
      <SettingGroup title="Password" help="Long text">
        <SettingRow label="Change password" sub="Takes a second" onClick={onClick} />
        <SettingRow label="Sign out" sub="You need your password to come back" help="More" control={<Button>Sign out</Button>} />
      </SettingGroup>,
    )
    expect(screen.getByRole('heading', { name: /Password/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'About password' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Change password/ }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'About sign out' })).toBeTruthy()
  })
})
