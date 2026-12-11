import { randomBytes } from 'node:crypto'
import { test as base, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { startServer, type Server } from './server'

export { expect }

/** A strong password the app's meter accepts ("Very strong"): random, 28 characters. */
export function strongPassword(): string {
  return 'Vx' + randomBytes(15).toString('base64url') + '!7'
}

export interface Member {
  name: string
  password: string
}

export function member(name: string): Member {
  return { name, password: strongPassword() }
}

type Fixtures = { server: Server }

// One server per spec file (per repetition), started when the file's first test needs it and stopped after its last
// test. A stopped server stays in the map: Playwright sets fixtures up again for every afterAll hook (baseURL needs
// `server`), and a later hook (withVault adds one) must get the stopped server back, not start a new one that nobody
// would stop (that leaked one `vault serve` per withVault file and project).
const servers = new Map<string, Promise<Server>>()
const key = (info: { file: string; repeatEachIndex: number }) => `${info.file}#${info.repeatEachIndex}`

/** Call at the top of a spec file: one fresh server (new data directory, own port) for the whole file. */
export function withServer(extraEnv: Record<string, string> = {}) {
  const test = base.extend<Fixtures>({
    server: async ({}, use, testInfo) => {
      let p = servers.get(key(testInfo))
      if (!p) {
        p = startServer(extraEnv)
        servers.set(key(testInfo), p)
      }
      await use(await p)
    },
    baseURL: async ({ server }, use) => use(server.url),
  })
  test.describe.configure({ mode: 'serial' })
  test.afterAll(async () => {
    const p = servers.get(key(test.info()))
    if (p) await (await p).stop() // stays in the map, stopped (see above)
  })
  return test
}

/** The app shell is up: the main navigation is visible. */
export async function expectShell(page: Page) {
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible()
}

async function fillPasswords(page: Page, password: string, again = true) {
  await page.getByLabel('Password', { exact: true }).fill(password)
  if (again) await page.getByLabel('Type it again').fill(password)
}

/** First run: the setup screen with the code from `vault invite`; creates the admin and lands in the app. */
export async function setUpAdmin(page: Page, server: Server, who: Member) {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Set up Vault' })).toBeVisible()
  await page.getByLabel('Setup code').fill(server.setupCode)
  await page.getByLabel('Your name').fill(who.name)
  await fillPasswords(page, who.password)
  await page.getByRole('checkbox', { name: /nobody can reset my password/ }).click()
  await page.getByRole('button', { name: 'Create my account' }).click()
  await expectShell(page)
}

/** Sign in on the sign-in screen (the account exists; this device has no keys). */
export async function signIn(page: Page, who: Member) {
  await expect(page.getByRole('heading', { name: /Sign in|Unlock Vault/ })).toBeVisible()
  await page.getByLabel('Your name').fill(who.name)
  await page.getByLabel('Password', { exact: true }).fill(who.password)
  await page.getByRole('button', { name: /^(Sign in|Unlock)$/ }).click()
}

/** Creates an invite through the admin API as the signed-in admin (the same call the admin page makes). */
export async function createInvite(page: Page, note = 'e2e', quotaGB = 100): Promise<string> {
  const res = await page.request.post('/api/admin/invites', {
    headers: { 'X-Vault': '1' },
    data: { quota: quotaGB * 1e9, note },
  })
  expect(res.status(), await res.text()).toBe(201)
  return ((await res.json()) as { code: string }).code
}

/** A second browser context joins with an invitation link and ends up signed in. */
export async function joinWithInvite(browser: Browser, server: Server, code: string, who: Member): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: server.url })
  const page = await context.newPage()
  await page.goto(`/#join=${code}`)
  await expect(page.getByRole('heading', { name: 'Join Vault' })).toBeVisible()
  await page.getByLabel('Your name').fill(who.name)
  await fillPasswords(page, who.password)
  await page.getByRole('checkbox', { name: /nobody can reset my password/ }).click()
  await page.getByRole('button', { name: 'Join' }).click()
  await expectShell(page)
  return { context, page }
}

/** Settings > Sign out of this device, then "Sign out" in the question that asks first. Ends on the "You are signed out" screen. */
export async function signOutOfDevice(page: Page) {
  await page.goto('/settings')
  await page.getByRole('button', { name: /^Sign out of this device/ }).click()
  await page.getByRole('dialog', { name: 'Sign out of this device?' }).getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible()
}

/** From the "You are signed out" screen to the sign-in form. */
export async function openSignIn(page: Page) {
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}
