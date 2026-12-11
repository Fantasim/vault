import { randomFile } from '../fixtures/make'
import { addFiles, expect, itemAction, waitAdded, waitForFiles, withVault } from '../support/vault'

// Every number stays true without a reload: space used, the Recently deleted count, in this tab and in a second tab.
const test = withVault()

test('used grows when a file is added; trashing frees nothing; emptying the bin frees it: no reload, two tabs', async ({ admin, phone }) => {
  test.skip(phone, 'the Recently deleted count sits in the rail of the computer layout')
  await waitForFiles(admin)
  const second = await admin.context().newPage() // a second tab of the same member, left on Settings
  await second.goto('/settings')
  await expect(second.getByRole('img', { name: /^Your space:/ })).toBeVisible()

  const nav = (p: typeof admin) => p.getByRole('navigation', { name: 'Main' }).first()
  // The rail no longer shows the figures: the space is read from the ring of Settings ("Your space: 3 MB used, no limit")
  const figure = async (p: typeof admin) => /^Your space: (.+?) used/.exec((await p.getByRole('img', { name: /^Your space:/ }).getAttribute('aria-label')) ?? '')![1]!
  const used = async (p: typeof admin) => {
    if (p === second) return figure(p)
    // this tab goes to Settings and back by the links of the rail: no reload
    await nav(p).getByRole('link', { name: 'Settings' }).click()
    const v = await figure(p)
    await nav(p).getByRole('link', { name: 'My files' }).click()
    return v
  }
  // Recently deleted only shows in the sidebar while it holds something (or while it is the page on screen)
  const bin = async (p: typeof admin) => {
    const link = nav(p).getByRole('link', { name: /Recently deleted/ })
    return (await link.count()) ? (await link.innerText()).replace(/\D+/g, '') : ''
  }

  const before = await used(admin)
  await addFiles(admin, [randomFile(3 * 1000 * 1000, 'three-mb.bin', 'live')])
  await waitAdded(admin, /added/)

  // 1. used grows, here and in the other tab, without a reload
  await expect.poll(() => used(admin), { timeout: 15_000 }).not.toBe(before)
  const grown = await used(admin)
  expect(grown).toMatch(/MB/)
  await expect.poll(() => used(second), { timeout: 15_000 }).toBe(grown)

  // 2. trashing: the file is in Recently deleted but still counts (used unchanged), the count shows 1
  await itemAction(admin, false, 'three-mb.bin', 'Delete')
  await admin.getByRole('dialog', { name: 'Delete 1 file?' }).getByRole('button', { name: 'Delete' }).click()
  await expect.poll(() => bin(admin), { timeout: 15_000 }).toBe('1')
  await expect.poll(() => bin(second), { timeout: 15_000 }).toBe('1')
  expect(await used(admin)).toBe(grown)
  expect(await used(second)).toBe(grown)

  // 3. emptying the bin frees the bytes and clears the count, in both tabs
  await nav(admin).getByRole('link', { name: /Recently deleted/ }).click() // in-app navigation: no reload
  await admin.getByRole('button', { name: 'Empty now' }).click()
  await admin.getByRole('dialog', { name: 'Delete for good?' }).getByRole('button', { name: 'Delete for good' }).click()
  await expect.poll(() => used(admin), { timeout: 15_000 }).toBe(before)
  await expect.poll(() => used(second), { timeout: 15_000 }).toBe(before)
  await expect.poll(() => bin(admin), { timeout: 15_000 }).toBe('')
  await expect.poll(() => bin(second), { timeout: 15_000 }).toBe('')
})
