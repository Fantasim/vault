import { expect, member, setUpAdmin, withServer } from '../support/app'

const test = withServer()
const admin = member('louis')

test('five wrong passwords pause sign-in, and even the right password waits', async ({ browser, server }) => {
  const first = await browser.newContext({ baseURL: server.url })
  await setUpAdmin(await first.newPage(), server, admin)
  await first.close()

  const context = await browser.newContext({ baseURL: server.url })
  const page = await context.newPage()
  await page.goto('/')
  const tryOnce = async (password: string) => {
    await page.getByLabel('Your name').fill(admin.name)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: /^Sign in/ }).click()
  }
  await tryOnce('wrong-password-number-1!!')
  await expect(page.getByText(/4 tries left/i)).toBeVisible()
  for (let i = 2; i <= 5; i++) await tryOnce(`wrong-password-number-${i}!!`)
  await expect(page.getByText(/paused for a little while/i)).toBeVisible() // 0 tries left: the 5th failure locked

  // even the right password is not tested while locked
  await tryOnce(admin.password)
  await expect(page.getByText(/Too many tries/i)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Sign in at/ })).toBeDisabled()
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)

  // reload: the pause is remembered by the server, not just by the page
  await page.reload()
  await tryOnce(admin.password)
  await expect(page.getByText(/Too many tries/i)).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  await context.close()
})
