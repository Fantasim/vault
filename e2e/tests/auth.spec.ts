import { expect, expectShell, member, openSignIn, setUpAdmin, signIn, signOutOfDevice, withServer } from '../support/app'

const test = withServer()
const admin = member('louis')

test('the first visit asks for the setup code and offers no sign-in', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Set up Vault' })).toBeVisible()
  await expect(page.getByLabel('Setup code')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create my account' })).toBeDisabled()
})

test('a weak password is refused by the meter, and so is a missing tick', async ({ page, server }) => {
  await page.goto('/')
  await page.getByLabel('Setup code').fill(server.setupCode)
  await page.getByLabel('Your name').fill(admin.name)
  await page.getByLabel('Password', { exact: true }).fill('summer2026')
  await page.getByLabel('Type it again').fill('summer2026')
  await page.getByRole('checkbox', { name: /nobody can reset my password/ }).click()
  await expect(page.getByText(/Too weak|Weak|Fair/).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create my account' })).toBeDisabled()

  // a strong password that does not match the repeat is refused too
  await page.getByLabel('Password', { exact: true }).fill(admin.password)
  await page.getByLabel('Type it again').fill(admin.password + 'x')
  await expect(page.getByRole('button', { name: 'Create my account' })).toBeDisabled()

  // strong, same, ticked: allowed, but not yet submitted
  await page.getByLabel('Type it again').fill(admin.password)
  await expect(page.getByTestId('strength-meter').getByText('Very strong')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create my account' })).toBeEnabled()
  await page.getByRole('checkbox', { name: /nobody can reset my password/ }).click()
  await expect(page.getByRole('button', { name: 'Create my account' })).toBeDisabled()
})

test('a wrong setup code is refused in plain words', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Setup code').fill('not-a-real-code')
  await page.getByLabel('Your name').fill('someone')
  await page.getByLabel('Password', { exact: true }).fill(admin.password)
  await page.getByLabel('Type it again').fill(admin.password)
  await page.getByRole('checkbox', { name: /nobody can reset my password/ }).click()
  await page.getByRole('button', { name: 'Create my account' }).click()
  await expect(page.getByText(/not valid|vault invite/i).first()).toBeVisible()
})

test('creating the first account makes the admin, who sees the Admin page', async ({ page, server }) => {
  await setUpAdmin(page, server, admin)
  await expect(page.getByRole('link', { name: /^(Admin|More)/ }).filter({ visible: true }).first()).toBeVisible() // sidebar or tab bar
  const me = await page.request.get('/api/me')
  expect(me.ok()).toBeTruthy()
  const body = await me.json()
  expect(body.user.admin).toBe(true)
  expect(body.quota).toBeNull() // no limit
  expect(typeof body.user.id).toBe('number')
  // the setup screen is gone for good
  const state = await (await page.request.get('/api/state')).json()
  expect(state.first).toBe(false)
})

test('a reload keeps you signed in without typing the password again', async ({ page }) => {
  await page.goto('/')
  await signIn(page, admin)
  await expectShell(page)
  await page.reload()
  await expectShell(page)
  await expect(page.getByRole('heading', { name: /Sign in|Unlock Vault/ })).toHaveCount(0)
  // a second tab of the same browser needs nothing either
  const tab = await page.context().newPage()
  await tab.goto('/')
  await expectShell(tab)
})

test('signing out of this device asks for the password again', async ({ page }) => {
  await page.goto('/')
  await signIn(page, admin)
  await expectShell(page)
  await signOutOfDevice(page)
  await openSignIn(page)
  await signIn(page, admin)
  await expectShell(page)
})

test('the session survives a server restart (it lives in the database)', async ({ page, server }) => {
  await page.goto('/')
  await signIn(page, admin)
  await expectShell(page)
  await server.restart()
  await page.reload()
  await expectShell(page)
})

test('a wrong password says how many tries are left and does not sign in', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Your name').fill(admin.name)
  await page.getByLabel('Password', { exact: true }).fill('definitely-not-the-password-1!')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText(/tries? left/i)).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
})
