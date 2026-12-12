import { text } from '../fixtures/make'
import { signIn } from '../support/app'
import { ADMIN, addFiles, closeUploadPanel, expect, goHome, waitAdded, waitForFiles, withVault } from '../support/vault'

// Activity (PROTOCOL.md 6.7): what each device did, the calendar, the devices, "It was me".
const test = withVault()
const SHOTS = process.env.E2E_SHOTS
const unique = (name: string) => ({ ...text(name), buffer: Buffer.from(`${name} ${Math.random()} ${Date.now()}`) })

async function openActivity(page: import('@playwright/test').Page, phone: boolean) {
  if (phone) {
    await page.goto('/more')
    await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: /^Activity/ }).click()
  } else {
    await goHome(page)
    await page.getByRole('region', { name: 'Activity' }).getByRole('link', { name: 'See everything' }).click()
  }
  await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible()
}

test('what this device did is listed, and with one device all is calm', async ({ admin, phone }) => {
  await goHome(admin)
  await addFiles(admin, [unique('act-a.txt'), unique('act-b.txt')])
  await waitAdded(admin, /^All 2 files added/)
  await closeUploadPanel(admin)
  if (!phone) {
    const panel = admin.getByRole('region', { name: 'Activity' })
    await expect(panel.getByText('Only your devices')).toBeVisible()
    await expect(panel.getByRole('button', { name: /^Today: \d+ things? done$/ })).toBeVisible()
    if (SHOTS) await admin.screenshot({ path: `${SHOTS}/act-home.png` })
  }
  await openActivity(admin, phone)
  const list = admin.getByRole('list', { name: 'What was done' })
  // the two finish in either order
  const added = list.getByRole('listitem').filter({ hasText: '2 files added' })
  await expect(added).toContainText(/act-[ab]\.txt, act-[ab]\.txt · This device/)
  await expect(list.getByRole('listitem').filter({ hasText: 'Signed in' }).first()).toBeVisible()
  await expect(admin.getByRole('region', { name: 'Your devices' }).getByRole('listitem')).toHaveCount(1)
  if (SHOTS) await admin.screenshot({ path: `${SHOTS}/act-page-${phone ? 'phone' : 'desktop'}.png` })
})

test('a second browser is a new device until "It was me", and it can be signed out from here', async ({ admin, phone, newPage }) => {
  const { page: other, context } = await newPage()
  await other.goto('/')
  await signIn(other, ADMIN)
  await waitForFiles(other)

  await openActivity(admin, phone)
  await admin.reload()
  await expect(admin.getByRole('heading', { name: 'A new device signed in' })).toBeVisible()
  const devices = admin.getByRole('region', { name: 'Your devices' })
  await expect(devices.getByRole('listitem')).toHaveCount(2)
  await expect(devices.getByRole('listitem').filter({ hasText: /New ·/ })).toHaveCount(1)
  // its sign-in is in the list with the gold mark, and today is a day to check
  const list = admin.getByRole('list', { name: 'What was done' })
  await expect(list.getByRole('img', { name: 'From another device' }).first()).toBeVisible()
  await expect(admin.getByRole('button', { name: /^Today: .*to check/ })).toBeVisible()
  if (SHOTS) await admin.screenshot({ path: `${SHOTS}/act-alert-${phone ? 'phone' : 'desktop'}.png` })

  // seen from the new device itself there is no warning about itself, and it cannot vouch for itself
  const res = await other.request.get('/api/activity/summary')
  const mine = ((await res.json()) as { devices: { id: number; this_device: boolean }[] }).devices.find((d) => d.this_device)!
  expect((await other.request.post(`/api/devices/${mine.id}/known`, { headers: { 'X-Vault': '1' } })).status()).toBe(409)

  await admin.getByRole('button', { name: 'It was me' }).first().click()
  await expect(admin.getByRole('heading', { name: 'Only your devices' })).toBeVisible()
  await expect(devices.getByRole('listitem').filter({ hasText: /New ·/ })).toHaveCount(0)

  // signing it out from here ends its session
  await devices.getByRole('button', { name: /^Sign out / }).click()
  await expect(devices.getByRole('listitem').filter({ hasText: /Signed out/ })).toHaveCount(1)
  await other.reload()
  await expect(other.getByRole('heading', { name: /Sign in|Unlock Vault/ })).toBeVisible()
  await context.close()
})

test('a wrong password on the account shows until it is confirmed', async ({ admin, phone, server }) => {
  const bad = await admin.request.fetch(`${server.url}/api/login`, {
    method: 'POST',
    headers: { 'X-Vault': '1', 'Content-Type': 'application/json' },
    data: { username: ADMIN.name, auth: Buffer.alloc(32, 7).toString('base64url') },
    failOnStatusCode: false,
  })
  expect(bad.status()).toBe(401)
  await openActivity(admin, phone)
  await admin.reload()
  await expect(admin.getByRole('heading', { name: 'A wrong password was tried' })).toBeVisible()
  await expect(admin.getByRole('list', { name: 'What was done' }).getByRole('listitem').filter({ hasText: 'Wrong password' })).toBeVisible()
  await admin.getByRole('button', { name: 'It was me' }).click()
  await expect(admin.getByRole('heading', { name: 'Only your devices' })).toBeVisible()
})
