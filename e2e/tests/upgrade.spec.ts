import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../support/app'
import { withVault } from '../support/vault'
import { addFiles, openFile, viewer } from '../support/media'

// Deploys while people have Vault open: the moments that broke on 11 Dec 2026 (files stuck on "Opening again" after a
// hard refresh, the "new version" banner coming back after every reload). The server serves the app from a folder
// (VAULT_WEB_DIR, dev mode only); a "deploy" stops it, puts the next version in that folder and starts it again.
//
// Versions are copies of the real build (web/dist) whose service worker differs, so the browser sees an update:
//  - A: the worker of the builds before the fix, which does not know the "claim this page" request
//  - B, C, D: the current worker, each with its own build mark
const DIST = resolve(import.meta.dirname, '../../web/dist')
const root = mkdtempSync(join(tmpdir(), 'vault-upgrade-'))
const live = join(root, 'live')

function deploy(version: string, patch: (sw: string) => string) {
  rmSync(live, { recursive: true, force: true })
  cpSync(DIST, live, { recursive: true })
  const sw = readFileSync(join(live, 'sw.js'), 'utf8')
  const next = patch(sw) + `\n// e2e build ${version}\n`
  writeFileSync(join(live, 'sw.js'), next)
}
const oldWorker = (sw: string) => {
  const patched = sw.replaceAll('op===`claim`', 'op===`claim-unknown-to-old-builds`')
  if (patched === sw) throw new Error('the worker no longer contains the claim request: update this test')
  return patched
}
const current = (sw: string) => sw

deploy('A', oldWorker)
const test = withVault({ VAULT_WEB_DIR: live })
test.afterAll(() => rmSync(root, { recursive: true, force: true }))

const NOTE = 'Upgrade check: the note still opens'

async function redeploy(server: { halt(): Promise<void>; start(): Promise<void> }, version: string, patch = current) {
  await server.halt()
  deploy(version, patch)
  await server.start()
}

/** The hourly check a page that stays open makes (src/pwa/register.ts), done now. */
async function checkForUpdate(page: Page) {
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.update()
  })
}

const banner = (page: Page) => page.getByText('A new version of Vault is ready.')
const controlled = (page: Page) => page.evaluate(() => Boolean(navigator.serviceWorker.controller))

async function opensTheNote(page: Page) {
  await openFile(page, 'note.txt')
  // well under the 20 s the page waits for a worker before giving up
  await expect(viewer(page).getByText(NOTE)).toBeVisible({ timeout: 8_000 })
  await page.keyboard.press('Escape')
}

test('version A is in charge of the page', async ({ admin }) => {
  await addFiles(admin, [{ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from(NOTE + '\n') }])
  await expect.poll(() => controlled(admin), { timeout: 20_000 }).toBe(true)
  await opensTheNote(admin)
})

test('after a deploy, a hard refresh (past the worker, old worker still active) still opens files', async ({ admin, server, browserName }) => {
  test.skip(browserName !== 'chromium', 'a hard refresh is driven through Chrome DevTools')
  await redeploy(server, 'B')
  const cdp = await admin.context().newCDPSession(admin)
  await cdp.send('Page.reload', { ignoreCache: true }) // Ctrl+Shift+R: the page loads past the worker
  await expect(admin.getByRole('navigation', { name: 'Main' }).first()).toBeVisible({ timeout: 30_000 })
  expect(await controlled(admin)).toBe(false)
  await opensTheNote(admin)
  expect(await controlled(admin)).toBe(true)
  await expect(banner(admin)).toHaveCount(0)
})

test('a tab left open during a deploy offers the new version; a plain reload switches to it and the offer is gone', async ({ admin, server }) => {
  await admin.reload() // make sure a worker is in charge whatever the previous test did
  await expect.poll(() => controlled(admin), { timeout: 20_000 }).toBe(true)
  await redeploy(server, 'C')
  await checkForUpdate(admin)
  await expect(banner(admin)).toBeVisible({ timeout: 20_000 })

  await admin.reload() // F5, not the banner's button
  await expect(admin.getByRole('navigation', { name: 'Main' }).first()).toBeVisible({ timeout: 30_000 })
  await expect
    .poll(() => admin.evaluate(async () => !(await navigator.serviceWorker.getRegistration())?.waiting), { timeout: 20_000 })
    .toBe(true)
  await expect(banner(admin)).toHaveCount(0)
  for (let i = 0; i < 2; i++) {
    await admin.reload()
    await expect(admin.getByRole('navigation', { name: 'Main' }).first()).toBeVisible({ timeout: 30_000 })
    await admin.waitForTimeout(1500)
    await expect(banner(admin)).toHaveCount(0)
  }
  await opensTheNote(admin)
})

test("the banner's Reload button switches to the new version", async ({ admin, server }) => {
  await redeploy(server, 'D')
  await checkForUpdate(admin)
  await expect(banner(admin)).toBeVisible({ timeout: 20_000 })
  await admin.getByRole('button', { name: 'Reload' }).click()
  await expect(admin.getByRole('navigation', { name: 'Main' }).first()).toBeVisible({ timeout: 30_000 })
  await expect(banner(admin)).toHaveCount(0)
  await expect.poll(() => controlled(admin), { timeout: 20_000 }).toBe(true)
  await opensTheNote(admin)
})
