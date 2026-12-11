import { expect, member, setUpAdmin, withServer } from '../support/app'
import { addFiles, login, openFile } from '../support/media'

// Stepping through files with the arrow keys must never lose a press, however fast the keys come (key repeat is about
// 30 a second) and wherever the focus is. Root cause of an old flake: the key listener was registered again after every
// step, and listened at `document` in the bubbling phase, where a focused header button's dialog could stop the event.
const test = withServer()
const admin = member('louis')

const names = Array.from({ length: 12 }, (_, i) => `f${String(i + 1).padStart(2, '0')}.txt`)

test('seed: twelve text files', async ({ page, server }) => {
  await setUpAdmin(page, server, admin)
  await addFiles(
    page,
    names.map((n) => ({ name: n, mimeType: 'text/plain', buffer: Buffer.from(`this is ${n}\n`) })),
  )
})

test('ten quick presses of ArrowRight land on the eleventh file', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'f01.txt')
  await expect(page.getByRole('dialog').getByText('1 of 12').first()).toBeVisible()
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('dialog').first().getByRole('heading', { name: 'f11.txt' }).first()).toBeVisible()
  await expect(page.getByRole('dialog').getByText('11 of 12').first()).toBeVisible()
  await expect(page.getByText('this is f11.txt')).toBeVisible()
  // and back again
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('dialog').first().getByRole('heading', { name: 'f07.txt' }).first()).toBeVisible()
})

test('the arrows also work while a button of the viewer has the focus', async ({ page, isMobile }) => {
  await login(page, admin)
  await openFile(page, 'f01.txt')
  // a computer has the round "Next file" arrow beside the file; a phone swipes, so its first button is Close
  await page.getByRole('button', { name: isMobile ? 'Close' : 'Next file' }).focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('dialog').first().getByRole('heading', { name: 'f06.txt' }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('dialog').first().getByRole('heading', { name: 'f09.txt' }).first()).toBeVisible()
})

test('the arrows are left alone while typing in the viewer search', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'f01.txt')
  await page.getByRole('button', { name: 'Find' }).click()
  const box = page.getByRole('searchbox').or(page.locator('.cm-search input')).first()
  await box.fill('this')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('dialog').first().getByRole('heading', { name: 'f01.txt' }).first()).toBeVisible() // still the first file: the keys moved the cursor
})
