// Helpers for specs that add real files through the UI and open them (preview, gallery, compress, admin, offline).
import { expect, type Locator, type Page } from '@playwright/test'
import type { Fixture } from '../fixtures/make'
import { expectShell, signIn, type Member } from './app'

/** Opens the app and signs in with the password (the keys of a fresh browser context are not on the device). */
export async function login(page: Page, who: Member): Promise<void> {
  await page.goto('/')
  await signIn(page, who)
  await expectShell(page)
  await expect(page.getByRole('heading', { name: 'My files' }).first()).toBeAttached()
}

type Payload = Fixture | string

const asPayload = (f: Payload) => (typeof f === 'string' ? f : { name: f.name, mimeType: f.mimeType, buffer: f.buffer })

/** The "Add files" picker of the current folder. */
export function picker(page: Page): Locator {
  return page.getByTestId('pick-files')
}

/** "All 3 files added" (the summary of a finished batch, in the panel or in its collapsed pill). */
export function allAdded(page: Page, n: number): Locator {
  return page.getByText(new RegExp(`All ${n} ${n === 1 ? 'file' : 'files'} added`)).first()
}

/** Picks files through the real "Add files" input and waits until the batch is finished. */
export async function addFiles(page: Page, files: Payload[], opts: { timeout?: number } = {}): Promise<void> {
  await picker(page).setInputFiles(files.map(asPayload) as never)
  await expect(allAdded(page, files.length)).toBeVisible({ timeout: opts.timeout ?? 90_000 })
  // close the finished panel so it never covers the page for the next step
  const close = page.getByRole('complementary', { name: 'Adding files' }).getByRole('button', { name: 'Close', exact: true })
  if (await close.isVisible().catch(() => false)) await close.click()
}

export function nameOf(f: Payload): string {
  return typeof f === 'string' ? f.split('/').pop()! : f.name
}

/** A file card/row of the folder on screen. */
export function fileButton(page: Page, name: string): Locator {
  return page.getByRole('button', { name: `Open ${name}`, exact: true })
}

export async function openFile(page: Page, name: string): Promise<void> {
  await fileButton(page, name).click()
}

/** The open viewer dialog (everything except the gallery). */
export function viewer(page: Page): Locator {
  return page.getByRole('dialog').first()
}

export async function closeViewer(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

/** Chunk reads the page makes: GET /api/files/{id}/chunks/{i}. Returns the list as requests happen. */
export function trackChunkReads(page: Page): { reads: { file: string; i: number; intent: string | undefined }[]; clear(): void } {
  const reads: { file: string; i: number; intent: string | undefined }[] = []
  // Chunks are fetched by the service worker, whose requests are reported on the context, not on the page.
  page.context().on('request', (req) => {
    const m = /\/api\/files\/([^/]+)\/chunks\/(\d+)$/.exec(new URL(req.url()).pathname)
    if (m) reads.push({ file: m[1]!, i: Number(m[2]), intent: req.headers()['x-vault-intent'] })
  })
  return { reads, clear: () => void reads.splice(0) }
}

/** The admin API through the signed-in page (same cookie, same CSRF header as the app). */
export async function api<T>(page: Page, method: 'GET' | 'POST' | 'DELETE', path: string, data?: unknown): Promise<{ status: number; body: T }> {
  const res = await page.request.fetch(path, { method, headers: { 'X-Vault': '1' }, data })
  const text = await res.text()
  return { status: res.status(), body: (text ? JSON.parse(text) : undefined) as T }
}

/** Must run BEFORE the first page.goto of a context: sets what the app does with photos and videos it is given. */
export async function setSmallerPref(page: Page, pref: 'ask' | 'keep' | 'smaller'): Promise<void> {
  await page.addInitScript((v) => {
    try {
      localStorage.setItem('vault.smallerPref', v)
    } catch {
      /* private mode */
    }
  }, pref)
}

/** An invite made through the admin API (the call the admin page makes); returns its code. */
export async function createInviteViaApi(page: Page, note = 'e2e', quotaGB = 100): Promise<string> {
  const r = await api<{ code: string }>(page, 'POST', '/api/admin/invites', { quota: quotaGB * 1e9, note })
  expect(r.status).toBe(201)
  return r.body.code
}

/** A real touch long press (Chromium only): finger down, held, finger up. Playwright's click is a mouse, which phones' press handlers ignore. */
export async function longPress(page: Page, target: Locator, holdMs = 700): Promise<void> {
  // centred, so it is not under the phone's tab bar when the finger lands
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const box = await target.boundingBox()
  if (!box) throw new Error('nothing to press')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await page.waitForTimeout(holdMs) // the hold itself is what is being tested
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

const SMALLER_RADIO = { ask: /ask each time/i, keep: /keep originals/i, smaller: /make smaller/i } as const

/**
 * The "When adding photos and videos" choice on Settings: a segmented control on a computer, and on a phone a row that
 * opens a sheet with the same three choices (it closes when one is picked). Opens the sheet when needed and returns the radio.
 */
export async function smallerRadio(page: Page, pref: keyof typeof SMALLER_RADIO): Promise<Locator> {
  const row = page.getByRole('button', { name: /^Make photos and videos smaller/ })
  const group = page.getByRole('radiogroup', { name: 'When adding photos and videos' })
  await expect(row.or(group)).toBeVisible()
  if (await row.isVisible()) await row.click()
  return group.getByRole('radio', { name: SMALLER_RADIO[pref] })
}

/** Opens the Details of the file in the viewer (a panel on a computer, a sheet on a phone). The panel keeps the way it was left, so it is opened only if it is closed. */
export async function showDetails(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Details', exact: true })
  await expect(toggle).toBeVisible()
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await expect(page.getByTestId('gallery-info')).toBeVisible()
}

/** Closes the viewer (and the Details sheet on top of it on a phone): Escape until no window is left. */
export async function closeViewerAndSheets(page: Page): Promise<void> {
  for (let i = 0; i < 3 && (await page.getByRole('dialog').count()) > 0; i++) {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
