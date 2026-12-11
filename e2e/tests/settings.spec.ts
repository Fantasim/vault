import { expect, expectShell, member, openSignIn, setUpAdmin, signIn, signOutOfDevice, withServer } from '../support/app'
import { smallerRadio } from '../support/media'

const test = withServer()
const admin = member('louis')
const newPassword = member('x').password

test('settings has every row of the mockup', async ({ page, server }) => {
  await setUpAdmin(page, server, admin)
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  // the space is one ring (a card on a computer, a strip on a phone); everything else is a row with its control
  await expect(page.getByRole('img', { name: /^Your space:/ })).toBeVisible()
  // grouped cards: each group is a labelled region holding its own rows
  const groups: Record<string, string[]> = {
    'Your space': [],
    Account: ['Change password', 'Sign in on another device', 'Sign out of this device'],
    'This device': ['Appearance'],
    'Adding files': ['Make photos and videos smaller'],
    About: ['How it works'],
  }
  for (const [group, rows] of Object.entries(groups)) {
    const card = page.getByRole('region', { name: group, exact: true })
    await expect(card).toBeVisible()
    for (const row of rows) await expect(card.getByText(row, { exact: true }).first()).toBeVisible()
  }
  await expect(page.getByRole('region', { name: 'Account' })).toContainText('Admin since')
})

test('on a computer the groups sit in two columns with their tops aligned; on a phone in one', async ({ page }) => {
  await page.goto('/')
  await signIn(page, admin)
  await expectShell(page)
  await page.goto('/settings')
  const box = async (name: string) => (await page.getByRole('region', { name, exact: true }).boundingBox())!
  const space = await box('Your space')
  const account = await box('Account')
  const phone = (page.viewportSize()?.width ?? 1280) < 768
  if (phone) {
    expect(Math.abs(space.x - account.x)).toBeLessThan(2) // one column
    expect(account.y).toBeGreaterThan(space.y)
  } else {
    expect(account.x).toBeGreaterThan(space.x + space.width - 2) // two columns
    expect(Math.abs(account.y - space.y)).toBeLessThan(4) // tops aligned
    expect(space.height).toBeLessThan(260) // Your space is compact, not stretched to its neighbour
  }
})

test('the photo and video preference is remembered after a reload', async ({ page }) => {
  await page.goto('/')
  await signIn(page, admin)
  await expectShell(page)
  await page.goto('/settings')
  await (await smallerRadio(page, 'keep')).click()
  await page.reload()
  await expect(await smallerRadio(page, 'keep')).toBeChecked()
})

test('a wrong current password is refused', async ({ page }) => {
  await page.goto('/')
  await signIn(page, admin)
  await expectShell(page)
  await page.goto('/settings')
  await page.getByRole('button', { name: /Change password/ }).click()
  await page.getByLabel('Current password').fill('not-my-current-password-9!')
  await page.getByLabel('New password').fill(newPassword)
  await page.getByLabel('Type it again').fill(newPassword)
  await page.getByRole('dialog').getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByText(/not your current password/i)).toBeVisible()
})

test('changing the password re-locks the same master key: the new one signs in, the old one does not', async ({ page }) => {
  await page.goto('/')
  await signIn(page, admin)
  await expectShell(page)
  await page.goto('/settings')
  await page.getByRole('button', { name: /Change password/ }).click()
  await page.getByLabel('Current password').fill(admin.password)
  await page.getByLabel('New password').fill(newPassword)
  await page.getByLabel('Type it again').fill(newPassword)
  await page.getByRole('dialog').getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByText(/password (was )?changed|Password changed/i).first()).toBeVisible()

  await signOutOfDevice(page)
  await openSignIn(page)
  // the old password no longer works
  await page.getByLabel('Your name').fill(admin.name)
  await page.getByLabel('Password', { exact: true }).fill(admin.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText(/tries? left|not right|wrong/i).first()).toBeVisible()
  // the new one opens the vault (the unlock step proves the master key was re-wrapped, not replaced)
  await signIn(page, { name: admin.name, password: newPassword })
  await expectShell(page)
})
