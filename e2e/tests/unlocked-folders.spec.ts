import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expect, member, setUpAdmin, withServer } from '../support/app'
import { addFiles, api, login, longPress, setSmallerPref } from '../support/media'
import * as more from '../fixtures/more'

const test = withServer()
const admin = member('louis')
const shots = process.env.E2E_SHOTS

/** Six minutes at 320 kbit/s: 14.4 MB. */
const longSong = () =>
  more.cachedPath('long-song.mp3', (out) => {
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'anoisesrc=duration=360:amplitude=0.2', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '320k', '-metadata', 'title=Long Song', out], { stdio: 'ignore' })
  })

type Row = { id: string; ext: string; open?: boolean; deleted_at?: number; light?: { size: number } | null }
type Index = { folders: { id: string; open?: boolean }[]; files: Row[] }
const index = async (p: Page) => (await api<Index>(p, 'GET', '/api/index?since=0')).body
/** Does the server have the key of the only file with this ending? */
const open = async (p: Page, ext: string) => (await index(p)).files.find((f) => f.ext === ext && !f.deleted_at)?.open ?? false
const snap = async (p: Page, name: string) => {
  if (!shots) return
  await p.waitForTimeout(500)
  await p.screenshot({ path: `${shots}/unlocked-${name}-${test.info().project.name}.png` })
}
const dialog = (p: Page) => p.getByRole('dialog')

async function newFolder(p: Page, name: string, unlocked: boolean) {
  await p.getByRole('button', { name: 'New folder' }).filter({ visible: true }).first().click()
  await dialog(p).getByLabel('Name').fill(name)
  await expect(dialog(p).getByRole('radio', { name: /^Locked/ })).toBeChecked() // locked unless chosen otherwise
  if (unlocked) await dialog(p).getByRole('radio', { name: /^Unlocked/ }).click()
  await snap(p, `new-${unlocked ? 'unlocked' : 'locked'}`)
  await dialog(p).getByRole('button', { name: 'Create' }).click()
  await expect(dialog(p)).toHaveCount(0)
}

/** The item menu on a computer, the sheet on a phone. */
async function choose(p: Page, folder: string, action: string, isMobile: boolean) {
  if (isMobile) {
    await longPress(p, p.getByRole('link', { name: `Open folder ${folder}` }))
    await p.getByRole('button', { name: 'More', exact: true }).filter({ visible: true }).last().click()
    await dialog(p).getByRole('button', { name: action }).click()
  } else {
    await p.getByRole('link', { name: `Open folder ${folder}` }).click({ button: 'right' })
    await p.getByRole('menuitem', { name: action }).click()
  }
}

test('a song in an unlocked folder plays without fetching all of it', async ({ page, server, browserName, isMobile }) => {
  test.skip(!more.hasFfmpeg, 'needs ffmpeg')
  test.setTimeout(120_000)
  await setSmallerPref(page, 'keep')
  await setUpAdmin(page, server, admin)
  await newFolder(page, 'Songs', true)
  await page.getByRole('link', { name: 'Open folder Songs' }).click()
  await expect(page.getByRole('link', { name: /^Unlocked: / })).toBeVisible()
  await addFiles(page, [longSong()])
  await expect.poll(() => open(page, 'mp3'), { timeout: 60_000 }).toBe(true)
  await snap(page, 'folder')

  let bytes = 0
  const urls = new Set<string>()
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    const plain = new Set<string>()
    cdp.on('Network.requestWillBeSent', (e) => {
      const path = new URL(e.request.url).pathname
      if (path.endsWith('/plain')) (plain.add(e.requestId), urls.add(path))
      if (path.startsWith('/stream/')) urls.add('stream')
    })
    cdp.on('Network.dataReceived', (e) => plain.has(e.requestId) && (bytes += e.dataLength))
  }
  await page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).first().getByRole('link', { name: 'Music', exact: true }).click()
  await page.getByRole('button', { name: 'Play Long Song' }).click()
  await expect.poll(() => page.evaluate(() => navigator.mediaSession?.playbackState), { timeout: 30_000 }).toBe('playing')
  const position = page.getByLabel('Position in the track').filter({ visible: true }).first()
  if (!isMobile) {
    await expect.poll(async () => Number(await position.inputValue()), { timeout: 30_000 }).toBeGreaterThan(5)
    await position.fill('300') // jumps without what is in between
    await expect.poll(async () => Number(await position.inputValue()), { timeout: 30_000 }).toBeGreaterThan(302)
  } else await page.waitForTimeout(8000)
  if (browserName === 'chromium') {
    console.log(`[unlocked] ${test.info().project.name}: ${(bytes / 1e6).toFixed(1)} MB of 14.4`)
    expect([...urls].some((u) => u.endsWith('/plain'))).toBe(true)
    expect(urls.has('stream')).toBe(false) // no locked pieces
    expect(bytes).toBeLessThan(10_000_000)
  }
})

test('the server makes the light copy of a song in an unlocked folder', async ({ page }) => {
  test.skip(!more.hasFfmpeg, 'needs ffmpeg')
  test.setTimeout(120_000)
  await login(page, admin)
  expect((await api<{ makes_light: boolean }>(page, 'GET', '/api/me')).body.makes_light).toBe(true)
  const light = async () => (await index(page)).files.find((f) => f.ext === 'mp3')?.light?.size ?? 0
  await expect.poll(light, { timeout: 90_000 }).toBeGreaterThan(1_000_000)
  expect(await light()).toBeLessThan(6_000_000)
})

test('a folder is unlocked with the password and locked again', async ({ page, isMobile }) => {
  await setSmallerPref(page, 'keep')
  await login(page, admin)
  await newFolder(page, 'Shows', false)
  await page.getByRole('link', { name: 'Open folder Shows' }).click()
  await addFiles(page, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }])
  await page.getByRole('link', { name: 'Back to My files' }).click()

  const mark = page.locator('[data-item]').filter({ hasText: 'Shows' }).getByRole('img', { name: 'Unlocked' })
  await choose(page, 'Shows', 'Unlock…', !!isMobile)
  await snap(page, 'ask')
  await dialog(page).getByLabel('Your password').fill('wrong password here')
  await dialog(page).getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(dialog(page).getByText('Wrong password.')).toBeVisible()
  expect(await open(page, 'txt')).toBe(false)
  await dialog(page).getByLabel('Your password').fill(admin.password)
  await dialog(page).getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(await open(page, 'txt')).toBe(true)
  await page.reload()
  await expect(mark).toBeVisible()
  await snap(page, 'mark')

  await choose(page, 'Shows', 'Lock…', !!isMobile)
  await snap(page, 'lock')
  await dialog(page).getByRole('button', { name: 'Lock', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(mark).toHaveCount(0)
  expect(await open(page, 'txt')).toBe(false)
})

test('moving a locked file into an unlocked folder asks for the password', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'the same dialog on a phone')
  await setSmallerPref(page, 'keep')
  await login(page, admin)
  await newFolder(page, 'Music box', true)
  await addFiles(page, [{ name: 'table.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') }])
  const file = page.getByRole('button', { name: 'Open table.csv' })
  await file.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to…' }).click()
  await dialog(page).getByRole('treeitem').filter({ hasText: 'Music box' }).getByRole('button').first().click()
  await dialog(page).getByRole('button', { name: 'Move here' }).click()
  const ask = page.getByRole('dialog', { name: 'Music box is unlocked' })
  await expect(ask).toBeVisible()
  await snap(page, 'move')
  expect(await open(page, 'csv')).toBe(false)
  await ask.getByLabel('Your password').fill(admin.password)
  await ask.getByRole('button', { name: 'Unlock and move' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect.poll(() => open(page, 'csv')).toBe(true)
  await page.getByRole('button', { name: 'Undo' }).click() // out again: locked, no question
  await expect.poll(() => open(page, 'csv')).toBe(false)
})
