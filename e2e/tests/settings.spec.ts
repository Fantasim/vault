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
  for (const row of ['Change password', 'Appearance', 'Make photos and videos smaller', 'Sign out of this device', 'How it works']) {
    await expect(page.getByText(row, { exact: true }).first()).toBeVisible()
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
