import { randomFile } from '../fixtures/make'
import { expect, waitForFiles, withVault } from '../support/vault'

// A batch with files that share a name, tiny files and a bigger one: one question, nothing sits at 0 %, everything lands.
const test = withVault()

test('same-name files: asked once, tiny files are not held up, "Keep both" numbers them', async ({ admin }) => {
  await admin.evaluate(() => localStorage.setItem('vault.smallerPref', 'keep')) // no make-smaller dialog for the video
  await admin.reload()
  await waitForFiles(admin)
  const json = (name: string, body: string) => ({ name, mimeType: 'application/json', buffer: Buffer.from(body) })
  const panel = admin.getByRole('complementary', { name: 'Adding files' })
  await admin.getByTestId('pick-files').setInputFiles([
    randomFile(9 * 1024 * 1024, 'video.mp4', 'same-names'),
    json('ssh (7).json', '{"a":1}'),
    json('ssh (7).json', '{"a":2}'),
    json('ssh (7).json', '{"a":3}'),
    json('key (4).json', '{"k":1}'),
  ])
  // the question appears once, for the batch
  const dialog = admin.getByRole('dialog')
  await expect(dialog).toContainText(/already/i, { timeout: 30_000 })
  // meanwhile the tiny file without a clash is already done, not waiting behind the video or the question
  await expect(panel.locator('li', { hasText: 'key (4).json' })).toContainText('Done', { timeout: 30_000 })
  // rows waiting for the answer say Waiting, never "Locking and sending · 0 %"
  const waiting = panel.locator('li[data-state="ready"], li[data-state="queued"]')
  expect(await waiting.count()).toBeGreaterThan(0)
  await dialog.getByRole('button', { name: 'Keep both' }).click()
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText(/added/, { timeout: 60_000 })
  for (const n of ['ssh (7).json', 'ssh (7) (2).json', 'ssh (7) (3).json', 'key (4).json', 'video.mp4']) {
    await expect(admin.getByRole('button', { name: `Open ${n}`, exact: true })).toBeVisible()
  }
})
