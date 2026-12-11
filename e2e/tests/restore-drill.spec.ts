import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from '../support/app'
import { ADMIN, withVault } from '../support/vault'
import { addFiles, login, openFile, viewer } from '../support/media'

// The disaster drill: the server and its disk are lost, only the Storage Box survives (the files and the nightly
// encrypted database copies). With the backup key, the database is restored on a new server, and a member signs in on
// a new device with the same password and opens the same file.
const test = withVault({ VAULT_BACKUP_KEY: 'ab'.repeat(32) })

const SECRET = 'Grand-mère’s recipe: 3 eggs, 200 g flour, a pinch of salt'

test('the server is lost: the database is restored from the box copy and every file opens again', async ({ admin, server, browser }) => {
  test.setTimeout(120_000)
  // 1. a file in a folder
  await addFiles(admin, [{ name: 'recipe.txt', mimeType: 'text/plain', buffer: Buffer.from(SECRET + '\n') }])
  await openFile(admin, 'recipe.txt')
  await expect(viewer(admin).getByText(SECRET)).toBeVisible()
  await admin.keyboard.press('Escape')

  // 2. the nightly copy, made now; it lands next to the files, under backups/
  const out = server.run(['backup'])
  expect(out).toContain('database copy sent to storage')
  const backups = join(server.filesDir, 'backups')
  const copies = readdirSync(backups).filter((n) => n.endsWith('.db.enc'))
  expect(copies).toHaveLength(1)

  // 3. disaster: the whole server disk is gone (database, thumbnails, cache); the box keeps the files and the copy
  await server.halt()
  rmSync(server.dataDir, { recursive: true, force: true })
  expect(existsSync(join(server.dataDir, 'vault.db'))).toBe(false)

  // 4. restore on the "new" server with the backup key, then start it
  mkdirSync(server.dataDir, { recursive: true, mode: 0o700 })
  const restored = server.run(['restore-backup', join(backups, copies[0]!), join(server.dataDir, 'vault.db')])
  expect(restored).toContain('Restored database written to')
  await server.start()

  // 5. a new device: nothing kept in the browser helps; the same password opens the same file
  const context = await browser.newContext({ baseURL: server.url })
  const page = await context.newPage()
  await login(page, ADMIN)
  await openFile(page, 'recipe.txt')
  await expect(viewer(page).getByText(SECRET)).toBeVisible()
  await context.close()
})

test('a restore with the wrong backup key fails and writes nothing', async ({ server }) => {
  const backups = join(server.filesDir, 'backups')
  const copy = readdirSync(backups).find((n) => n.endsWith('.db.enc'))!
  const out = join(server.dataDir, 'wrong-key.db')
  expect(() => server.run(['restore-backup', join(backups, copy), out], { VAULT_BACKUP_KEY: 'cd'.repeat(32) })).toThrow()
  expect(existsSync(out)).toBe(false)
})
