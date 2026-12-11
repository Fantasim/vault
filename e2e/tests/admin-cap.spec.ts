import { expect, member, setUpAdmin, withServer } from '../support/app'
import { addFiles, api, login, picker } from '../support/media'
import * as fx from '../fixtures/make'

// A Vault that is nearly full: the service cap is tiny (about 52 KB), so the second file is refused.
const test = withServer({ VAULT_MAX_TOTAL_GB: '0.00005' })
const admin = member('louis')

test('when Vault reaches its limit nobody can add, and the member is told in plain words', async ({ page, server }) => {
  await setUpAdmin(page, server, admin)
  // fill the Vault exactly to its cap: stored size = plain size + 28 bytes per piece
  const o0 = await api<{ service_cap: number; stored: number }>(page, 'GET', '/api/admin/overview')
  const cap = o0.body.service_cap
  expect(cap).toBeGreaterThan(40_000)
  expect(cap).toBeLessThan(60_000)
  await addFiles(page, [fx.randomFile(cap - 28, 'fills-vault.bin')])
  await picker(page).setInputFiles([{ name: 'too-much.bin', mimeType: 'application/octet-stream', buffer: fx.randomFile(2_000, 'too-much.bin').buffer }])
  const panel = page.getByRole('complementary', { name: 'Adding files' })
  await expect(panel.getByText(/Vault is full, so nobody can add files right now/).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Open too-much.bin' })).toHaveCount(0)
  const o = await api<{ service_cap: number; stored: number }>(page, 'GET', '/api/admin/overview')
  expect(o.body.stored).toBe(cap)
})

test('the admin page says Vault reached its limit and what members will see', async ({ page }) => {
  await login(page, admin)
  await page.goto('/admin')
  await expect(page.getByText(/Vault reached its .* limit\. Nobody can add files\./)).toBeVisible()
  // the ring of the Vault's space says the limit it stopped at (the old "Full: 100 % of" line became the ring's name)
  await expect(page.getByRole('img', { name: /Vault space: .* Vault limit 50 KB/ })).toBeVisible()
})
