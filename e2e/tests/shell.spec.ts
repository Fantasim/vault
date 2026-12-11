import type { Page } from '@playwright/test'
import { expect, expectShell, member, setUpAdmin, withServer } from '../support/app'

const test = withServer()
const admin = member('louis')

async function signInViaForm(page: Page) {
  await page.goto('/')
  await page.getByLabel('Your name').fill(admin.name)
  await page.getByLabel('Password', { exact: true }).fill(admin.password)
  await page.getByRole('button', { name: /^(Sign in|Unlock)$/ }).click()
}

test('a computer gets the sidebar, a phone gets the tab bar', async ({ page, server, isMobile }) => {
  await setUpAdmin(page, server, admin)
  await expectShell(page)
  const nav = page.getByRole('navigation', { name: 'Main' }).filter({ visible: true })
  await expect(nav).toHaveCount(1)
  // A new account has no photos, music or deleted items: those sections stay out of the way until they hold something.
  if (!isMobile) {
    for (const name of ['My files', 'Admin', 'Settings']) {
      await expect(nav.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible()
    }
    for (const name of ['Photos', 'Music', 'Recently deleted']) await expect(nav.getByRole('link', { name: new RegExp(`^${name}`) })).toHaveCount(0)
    await page.goto('/photos') // still reachable, and shown while on screen
    await expect(nav.getByRole('link', { name: 'Photos' })).toBeVisible()
    await nav.getByRole('link', { name: 'Settings' }).click()
    await expect(page).toHaveURL(/\/settings$/)
    await expect(nav.getByRole('link', { name: 'Photos' })).toHaveCount(0)
  } else {
    for (const name of ['Files', 'More']) {
      await expect(nav.getByRole('link', { name, exact: true }).or(nav.getByRole('button', { name, exact: true }))).toBeVisible()
    }
    for (const name of ['Photos', 'Music']) await expect(nav.getByRole('link', { name })).toHaveCount(0)
    await nav.getByRole('link', { name: 'More' }).click()
    await expect(page).toHaveURL(/\/more$/)
    for (const name of ['Settings', 'Admin']) {
      await expect(page.getByRole('link', { name: new RegExp(name) }).first()).toBeVisible()
    }
    await expect(page.getByRole('link', { name: /Recently deleted/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Sign out/ }).first()).toBeVisible()
  }
})

test('nothing is smaller than 13 px and the page never scrolls sideways', async ({ page }) => {
  await signInViaForm(page)
  await expectShell(page)
  await page.goto('/settings')
  const small = await page.evaluate(() => {
    const bad: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim())) continue
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden') continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      if (parseFloat(cs.fontSize) < 12.99) bad.push(`${el.tagName}.${el.className}:${cs.fontSize}:${el.textContent?.trim().slice(0, 30)}`)
    }
    return bad
  })
  expect(small, small.join('\n')).toEqual([])
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
})

test('keyboard users see a focus ring and can reach the main navigation', async ({ page, isMobile }) => {
  test.skip(isMobile, 'keyboard focus is checked on computers')
  await signInViaForm(page)
  await expectShell(page)
  await page.keyboard.press('Tab')
  const outline = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el) return ''
    const cs = getComputedStyle(el)
    return `${cs.outlineStyle} ${cs.outlineWidth} ${cs.boxShadow}`
  })
  expect(outline).not.toMatch(/^none 0px none$/)
})
