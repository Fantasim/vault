// Helpers for the files, upload and download specs: a signed-in admin page that lives for the whole spec file,
// extra members, and small UI helpers (the real screens are driven, never the API, except to set up or to assert).
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { writeTo, type Fixture } from '../fixtures/make'
import { createInvite, expect, expectShell, joinWithInvite, member, setUpAdmin, withServer, type Member } from './app'
import { longPress } from './media'
import type { Server } from './server'

export { expect, member }
export type { Member }

interface Signed {
  context: BrowserContext
  page: Page
}

type Fx = {
  /** The admin ("louis"), signed in on one page that stays open for the whole spec file */
  admin: Page
  /** True on the phone project (bottom tab bar, bottom sheets) */
  phone: boolean
  /** Opens another browser context of the same kind (desktop or phone) with the same viewport options */
  newPage: () => Promise<Signed>
}

export const ADMIN = member('louis')

/** Like withServer(), plus `admin` (signed in once per file), `phone` and `newPage`. */
export function withVault(extraEnv: Record<string, string> = {}) {
  const base = withServer(extraEnv)
  const open = new Map<string, Promise<Signed>>() // by spec file
  const test = base.extend<Fx>({
    phone: async ({ isMobile }, use) => use(Boolean(isMobile)),
    newPage: async ({ browser, server, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch }, use) => {
      await use(async () => {
        const context = await browser.newContext({ baseURL: server.url, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, acceptDownloads: true })
        const page = await context.newPage()
        keep(server.url, context)
        return { context, page }
      })
    },
    admin: async ({ browser, server, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch }, use, testInfo) => {
      let p = open.get(testInfo.file)
      if (!p) {
        p = (async () => {
          const context = await browser.newContext({ baseURL: server.url, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, acceptDownloads: true })
          const page = await context.newPage()
          await setUpAdmin(page, server, ADMIN)
          await waitForFiles(page)
          return { context, page }
        })()
        open.set(testInfo.file, p)
      }
      const s = await p
      await use(s.page)
    },
  })
  const contexts = new Map<string, BrowserContext[]>()
  function keep(url: string, c: BrowserContext) {
    const l = contexts.get(url) ?? []
    l.push(c)
    contexts.set(url, l)
  }
  test.afterAll(async () => {
    const file = test.info().file
    const s = open.get(file)
    open.delete(file)
    if (s) await (await s).context.close().catch(() => undefined)
    for (const [, l] of contexts) for (const c of l) await c.close().catch(() => undefined)
    contexts.clear()
  })
  return test
}

// ------------------------------------------------------------------ people

/** The admin makes an invite (API, the admin page itself is tested in admin-dialogs) and a new member joins in a new context. */
export async function addMember(admin: Page, browser: Browser, server: Server, who: Member, quotaGB = 100): Promise<Signed> {
  const code = await createInvite(admin, who.name, quotaGB)
  const { context, page } = await joinWithInvite(browser, server, code, who)
  await waitForFiles(page)
  return { context, page }
}

/** Creates an invite with an exact quota in bytes (the minimum is 100 MiB) through the admin API. */
export async function inviteBytes(admin: Page, quota: number, note = 'small'): Promise<string> {
  const res = await admin.request.post('/api/admin/invites', { headers: { 'X-Vault': '1' }, data: { quota, note } })
  expect(res.status(), await res.text()).toBe(201)
  return ((await res.json()) as { code: string }).code
}

// ------------------------------------------------------------------ screens

/** The files screen is up and the member's list has finished loading. */
export async function waitForFiles(page: Page) {
  await expectShell(page)
  await expect(page.getByTestId('files-page')).toBeVisible()
  await expect(page.getByRole('status', { name: 'Opening your list of files' })).toHaveCount(0)
}

export async function goHome(page: Page) {
  await page.goto('/')
  await waitForFiles(page)
}

export function folderIdOf(page: Page): string {
  const m = /\/f\/([^/?#]+)/.exec(new URL(page.url()).pathname)
  return m?.[1] ?? ''
}

/** A phone keeps an item selected after an action on it (long press, then the bar); leave that mode before navigating. */
export async function endSelection(page: Page) {
  const cancel = page.getByRole('toolbar', { name: 'Selected items', exact: true }).getByRole('button', { name: 'Cancel' })
  if (await cancel.isVisible().catch(() => false)) await cancel.click()
}

/** Opens a folder card by name (from the current folder). */
export async function openFolder(page: Page, name: string) {
  await endSelection(page)
  await page.getByRole('link', { name: `Open folder ${name}`, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name, includeHidden: true })).toBeAttached()
}

export async function createFolderUI(page: Page, name: string) {
  await page.getByRole('button', { name: 'New folder' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New folder' })
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('link', { name: `Open folder ${name}`, exact: true })).toBeVisible()
}

/** A file card or row by exact name. */
export function fileItem(page: Page, name: string) {
  return page.locator('[data-item]').filter({ has: page.getByRole('button', { name: new RegExp(`^(Open|Select) ${escapeRe(name)}$`) }) })
}

export function folderItem(page: Page, name: string) {
  // grid cards say "Open folder X", list rows are named X
  return page.locator('[data-item]').filter({ has: page.getByRole('link', { name: new RegExp(`^(Open folder )?${escapeRe(name)}$`) }) })
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * One item's action. On a computer: its "More for <name>" button opens a menu. A phone has no per-item button: a long press
 * selects the item, then the bar above the dock offers Download, Move to… and Delete, and "More" (the sheet with the
 * rest: Rename, Details…).
 */
export async function itemAction(page: Page, phone: boolean, itemName: string, action: string | RegExp) {
  const exact = typeof action === 'string'
  if (!phone) {
    await page.getByRole('button', { name: `More for ${itemName}`, exact: true }).first().click({ force: true })
    await page.getByRole('menuitem', { name: action, exact }).click()
    return
  }
  await endSelection(page)
  const item = page.locator('[data-item]').filter({ has: page.getByRole('button', { name: new RegExp(`^(Open|Select) ${escapeRe(itemName)}$`) }).or(page.getByRole('link', { name: new RegExp(`^(Open folder )?${escapeRe(itemName)}$`) })) })
  await longPress(page, item.first())
  const bar = page.getByRole('toolbar', { name: 'Actions for selected items' })
  if (typeof action === 'string' && ['Download', 'Move to…', 'Delete'].includes(action)) {
    await bar.getByRole('button', { name: action, exact: true }).click()
    return
  }
  await bar.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: action, exact }).click()
}

// ------------------------------------------------------------------ adding

export const asFile = (f: Fixture) => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer })

/** "Add files" through the real file chooser input of the files screen. */
export async function addFiles(page: Page, files: Fixture[]) {
  // Playwright refuses buffers over 50 MB: when one file is that big, all of them go through temporary files instead
  if (files.some((f) => f.buffer.length > 40 * 1024 * 1024)) {
    const dir = mkdtempSync(join(tmpdir(), 'vault-e2e-pick-'))
    await page.getByTestId('pick-files').setInputFiles(files.map((f) => writeTo(dir, f)))
    return
  }
  await page.getByTestId('pick-files').setInputFiles(files.map(asFile))
}

/** The adding panel's heading, e.g. "All 2 files added". */
export function uploadHead(page: Page) {
  return page.getByRole('complementary', { name: 'Adding files' }).getByRole('heading', { level: 2 })
}

/** Waits until nothing is being added and returns the panel's summary line. */
export async function waitAdded(page: Page, text: string | RegExp = /added/) {
  await expect(async () => {
    const aside = page.getByRole('complementary', { name: 'Adding files' })
    const pill = page.getByRole('button', { name: /Show details/ })
    if (!(await aside.isVisible()) && (await pill.isVisible())) await pill.click()
    await expect(uploadHead(page)).toHaveText(text, { timeout: 2000 })
  }).toPass({ timeout: 60_000 })
}

export async function closeUploadPanel(page: Page) {
  const aside = page.getByRole('complementary', { name: 'Adding files' })
  if (!(await aside.isVisible())) await page.getByRole('button', { name: /Show details/ }).click()
  await aside.getByRole('button', { name: 'Close' }).click()
  await expect(aside).toHaveCount(0)
}

// ------------------------------------------------------------------ API reads (assertions only)

export async function apiJson<T = any>(page: Page, path: string): Promise<T> {
  const r = await page.request.get(path)
  expect(r.status(), `${path}: ${await r.text()}`).toBe(200)
  return (await r.json()) as T
}

export interface ApiFile {
  id: string
  folder: string
  size: number
  chunks: number
  meta: string
  key_wrap: string
  ext: string
  kind: string
  thumb: boolean
  deleted_at?: number
}
export interface ApiFolder {
  id: string
  parent: string
  name: string
  deleted_at?: number
}
export async function apiIndex(page: Page): Promise<{ files: ApiFile[]; folders: ApiFolder[]; rev: number }> {
  return apiJson(page, '/api/index?since=0')
}

export const sha256 = (b: Buffer | Uint8Array) => createHash('sha256').update(b).digest('hex')

// ------------------------------------------------------------------ the server's disk

/** Every regular file under a directory (recursive). */
export function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) out.push(...walk(p))
    else if (st.isFile()) out.push(p)
  }
  return out
}

export function readAll(paths: string[]): Buffer {
  return Buffer.concat(paths.map((p) => readFileSync(p)))
}

// ------------------------------------------------------------------ dropping files and folders

export interface DropNode {
  name: string
  /** A file: its bytes. A folder: leave out and give `children`. */
  bytes?: Buffer
  type?: string
  children?: DropNode[]
  /** Pretend the file has this size (to test a limit without making a huge file) */
  fakeSize?: number
}

/**
 * Drops files and folders on the files screen the way a browser reports a drop from the desktop: a DataTransfer whose
 * items give `webkitGetAsEntry()` entries (folders can be read entry by entry). A real operating-system drop cannot be
 * scripted, so this dispatches the same events with the same entry objects; the app and react-dropzone run as in use.
 */
export async function dropTree(page: Page, nodes: DropNode[]) {
  const wire = (n: DropNode): any => ({
    name: n.name,
    b64: n.bytes ? n.bytes.toString('base64') : undefined,
    type: n.type ?? '',
    fakeSize: n.fakeSize,
    children: n.children?.map(wire),
  })
  await page.evaluate((tree) => {
    const mkFile = (n: any) => {
      const bin = n.b64 ? Uint8Array.from(atob(n.b64), (c) => c.charCodeAt(0)) : new Uint8Array(0)
      const f = new File([bin], n.name, { type: n.type })
      if (n.fakeSize) Object.defineProperty(f, 'size', { value: n.fakeSize })
      return f
    }
    const entry = (n: any, parent: string): any => {
      const fullPath = `${parent}/${n.name}`
      if (n.children)
        return {
          isDirectory: true,
          isFile: false,
          name: n.name,
          fullPath,
          createReader() {
            let done = false
            return {
              readEntries(ok: (e: any[]) => void) {
                if (done) return ok([])
                done = true
                ok(n.children.map((c: any) => entry(c, fullPath)))
              },
            }
          },
        }
      return { isDirectory: false, isFile: true, name: n.name, fullPath, file: (ok: (f: File) => void) => ok(mkFile(n)) }
    }
    const items = tree.map((n: any) => {
      const e = entry(n, '')
      return { kind: 'file', type: '', webkitGetAsEntry: () => e, getAsFile: () => (e.isFile ? mkFile(n) : null) }
    })
    const dt = { types: ['Files'], items, files: [], dropEffect: 'copy', effectAllowed: 'all' }
    const el = document.querySelector('[data-testid="files-page"]')!
    for (const type of ['dragenter', 'dragover', 'drop']) {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'dataTransfer', { value: dt })
      el.dispatchEvent(ev)
    }
  }, nodes.map(wire))
}

/**
 * Drops plain files the way some sources report them: no folder entries at all (`webkitGetAsEntry()` is null), only
 * `getAsFile()`. react-dropzone then names each file "./name": that "." must never become a folder.
 */
export async function dropPlainFiles(page: Page, files: { name: string; bytes: Buffer; type?: string }[]) {
  await page.evaluate((list) => {
    const mk = (n: any) => new File([Uint8Array.from(atob(n.b64), (c) => c.charCodeAt(0))], n.name, { type: n.type })
    const items = list.map((n: any) => ({ kind: 'file', type: n.type, webkitGetAsEntry: () => null, getAsFile: () => mk(n) }))
    const dt = { types: ['Files'], items, files: list.map(mk), dropEffect: 'copy', effectAllowed: 'all' }
    const el = document.querySelector('[data-testid="files-page"]')!
    for (const type of ['dragenter', 'dragover', 'drop']) {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'dataTransfer', { value: dt })
      el.dispatchEvent(ev)
    }
  }, files.map((f) => ({ name: f.name, b64: f.bytes.toString('base64'), type: f.type ?? '' })))
}

/** Bytes of a Playwright download. */
export async function downloadBytes(download: import('@playwright/test').Download): Promise<Buffer> {
  const path = await download.path()
  return readFileSync(path)
}
