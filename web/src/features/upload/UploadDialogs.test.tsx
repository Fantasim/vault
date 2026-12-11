import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui'
import { UploadDialogs } from './UploadDialogs'
import { useUploads } from './store'

const show = () =>
  render(
    <TooltipProvider>
      <UploadDialogs />
    </TooltipProvider>,
  )

beforeEach(() => useUploads.getState().reset())
afterEach(cleanup)

describe('the questions of the adding engine', () => {
  test('same name: one sentence, the new name, Keep both or Cancel', async () => {
    const resolve = vi.fn()
    const user = userEvent.setup()
    useUploads.setState({ asks: [{ id: 'a', kind: 'clash', names: ['Budget.csv'], folder: 'Summer 2026', resolve }] })
    show()
    expect(screen.getByRole('dialog', { name: 'Same name' })).toBeTruthy()
    expect(screen.getByText('There is already a Budget.csv here.')).toBeTruthy()
    expect(screen.getByText('New one: Budget (2).csv')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Keep both' }))
    expect(resolve).toHaveBeenCalledWith(true)
    expect(useUploads.getState().asks).toHaveLength(0)
  })

  test('Escape is the same as Cancel', async () => {
    const resolve = vi.fn()
    const user = userEvent.setup()
    useUploads.setState({ asks: [{ id: 'a', kind: 'clash', names: ['a.txt', 'b.txt'], folder: 'My files', resolve }] })
    show()
    expect(screen.getByText('2 files have names that are already taken here.')).toBeTruthy()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(resolve).toHaveBeenCalledWith(false))
  })

  test('not enough space: the figures in one sentence, the space bar, Add what fits', async () => {
    const resolve = vi.fn()
    const user = userEvent.setup()
    useUploads.setState({ asks: [{ id: 'a', kind: 'no-space', needed: 14.1e9, left: 12e9, used: 188e9, quota: 200e9, resolve }] })
    show()
    expect(screen.getByRole('dialog', { name: 'Not enough space' })).toBeTruthy()
    expect(screen.getByText('These files need 14.1 GB and you have 12 GB left. Ask Louis for more, or add fewer files.')).toBeTruthy()
    expect(screen.getByRole('meter', { name: 'Your space: 188 GB of 200 GB used' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Add what fits' }))
    expect(resolve).toHaveBeenCalledWith('fit')
  })

  test('a dropped folder: what it holds and where it goes', async () => {
    const resolve = vi.fn()
    const user = userEvent.setup()
    useUploads.setState({
      asks: [{ id: 'a', kind: 'folder', name: 'Italy 2025', tops: 1, folders: 14, files: 340, bytes: 12.4e9, into: 'Family', sample: '', resolve }],
    })
    show()
    expect(screen.getByRole('dialog', { name: 'Add the folder Italy 2025?' })).toBeTruthy()
    expect(screen.getByText('14 folders, 340 files, 12.4 GB will be added inside Family, with its folders as they are.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Add folder' }))
    expect(resolve).toHaveBeenCalledWith(true)
  })
})
