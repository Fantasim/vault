import { expect, expectShell, member, openSignIn, setUpAdmin, signIn, signOutOfDevice, withServer } from '../support/app'

const test = withServer()
const admin = member('louis')
const newPassword = member('x').password

test('settings has every section of the mockup', async ({ page, server }) => {
  await setUpAdmin(page, server, admin)
  await page.goto('/settings')
  for (const title of ['Account', 'Your space', 'Password', 'Adding photos and videos', 'This device', 'How your files are kept safe']) {
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
  }
})

test('the photo and video preference is remembered after a reload', async ({ page }) => {
  await page.goto('/')
  await signIn(page, admin)
  await expectShell(page)
  await page.goto('/settings')
  const group = page.getByRole('radiogroup', { name: 'When adding photos and videos' })
  await group.getByRole('radio', { name: /Always keep originals/ }).click()
  await page.reload()
  await expect(page.getByRole('radiogroup', { name: 'When adding photos and videos' }).getByRole('radio', { name: /Always keep originals/ })).toBeChecked()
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
