import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HowItWorksPage } from './HowItWorksPage'

afterEach(cleanup)

describe('How it works', () => {
  it('tells the story in the order of the board: the lock, three steps, who sees what, what to know', () => {
    render(<HowItWorksPage onBack={() => undefined} />)
    const headings = screen.getAllByRole('heading').map((h) => h.textContent)
    expect(headings).toEqual([
      'How it works',
      'Locked on your device. Only you hold the key.',
      '1. Your password never leaves your device',
      '2. Each file is locked before it is sent',
      '3. The server only stores sealed boxes',
      'Who can see what',
      'What to know',
    ])
    expect(screen.getByText('Only you can open what is locked, and whoever has a link you shared.')).toBeTruthy()
    expect(screen.getAllByLabelText('Sealed: only you can open your files').length).toBeGreaterThan(0)
  })

  it('says what the server never gets and cannot read', () => {
    render(<HowItWorksPage onBack={() => undefined} />)
    expect(screen.getByText('Never gets your password')).toBeTruthy()
    expect(screen.getByText('It cannot read the names or the photos, not even the small preview pictures.')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Sealed boxes' })).toBeTruthy()
  })

  it('lists who can see what, as PROTOCOL says: Louis sees sizes, kinds and sign-in times, never names or files', () => {
    render(<HowItWorksPage onBack={() => undefined} />)
    const table = screen.getByRole('table', { name: 'Who can see what' })
    const columns = within(table).getAllByRole('columnheader').map((c) => c.textContent)
    expect(columns).toEqual(['You', 'Louiswho runs Vault', 'Hosting companykeeps the sealed boxes'])
    const seen = (row: string) =>
      within(within(table).getByRole('row', { name: new RegExp(row) }))
        .getAllByRole('img')
        .map((m) => m.getAttribute('aria-label'))
    expect(seen('Your photos and files')).toEqual(['Can see', 'Cannot see', 'Cannot see'])
    expect(seen('File names')).toEqual(['Can see', 'Cannot see', 'Cannot see'])
    expect(seen('How much space you use')).toEqual(['Can see', 'Can see', 'Cannot see'])
    expect(seen('What kind of file it is')).toEqual(['Can see', 'Can see', 'Cannot see'])
    expect(seen('When you signed in')).toEqual(['Can see', 'Can see', 'Cannot see'])
  })

  it('lists what to know, with the exact wording of the deleted files and the safety copies', () => {
    render(<HowItWorksPage onBack={() => undefined} />)
    expect(screen.getByText('Nobody can reset your password. If you forget it, your files are lost.')).toBeTruthy()
    expect(
      screen.getByText(
        'Deleted files leave Recently deleted after 12 hours. A safety copy can remain for up to 7 days. It is still sealed, so nobody can open it.',
      ),
    ).toBeTruthy()
    expect(screen.getByText('Vault keeps one copy of your files, with a snapshot every day kept for 7 days.')).toBeTruthy()
    expect(screen.getByText('If you share a link, anyone who has that link can open what you shared, until you stop it.')).toBeTruthy()
  })

  it('has a way back', async () => {
    const onBack = vi.fn()
    render(<HowItWorksPage onBack={onBack} />)
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalled()
  })
})
