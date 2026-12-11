import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { png } from '../fixtures/make'
import { expectShell, signIn, strongPassword } from '../support/app'
import {
  ADMIN,
  addFiles,
  apiIndex,
  closeUploadPanel,
  createFolderUI,
  downloadBytes,
  expect,
  fileItem,
  folderItem,
  goHome,
  itemAction,
  openFolder,
  readAll,
  sha256,
  waitAdded,
  waitForFiles,
  walk,
  withVault,
} from '../support/vault'

// The promise of the whole product: the server and the storage hold nothing readable. Names, folder names and
// contents are typed into the real screens; then the server's own disk and database are searched for them.
const test = withVault()

const MARKER = 'ZEBRA-PLAINTEXT-MARKER-91c3'
const FOLDER = 'Zebra Secret Folder'
const LEDGER = { name: 'zebra-ledger-QX7.txt', mimeType: 'text/plain', buffer: Buffer.from(`${MARKER} the numbers are 4242 and 1717`) }
const NOTES = { name: 'zebra-notes-QX7.md', mimeType: 'text/markdown', buffer: Buffer.from(`# ${MARKER}\n\nsecret plan for the garden\n`) }
const PHOTO = png(120, 90, [200, 30, 60], 'zebra-photo-QX7.png')
// (names whole, not "qx7" alone: three letters turn up by chance in megabytes of ciphertext, a full name never does)
const NEEDLES = ['zebra', 'zebra-ledger-qx7', 'zebra-notes-qx7', 'zebra-photo-qx7', 'ledger', 'secret plan', 'secret numbers', 'garden', '4242', 'marker-91c3', 'ihdr']

test('names, folder names and contents are typed in the app; the server holds none of them', async ({ admin, server }) => {
  await goHome(admin)
  await createFolderUI(admin, FOLDER)
  await openFolder(admin, FOLDER)
  await addFiles(admin, [LEDGER, NOTES, PHOTO])
  await waitAdded(admin, /^All 3 files added/)
  await closeUploadPanel(admin)
  for (const n of [LEDGER.name, NOTES.name, PHOTO.name]) await expect(fileItem(admin, n)).toBeVisible()
  await admin.reload() // the list comes from the server again
  await waitForFiles(admin)

  // every file the server owns: the database and its log, the thumbnails, every stored piece
  const everything = [...walk(server.dataDir), ...walk(server.filesDir)]
  expect(everything.length).toBeGreaterThan(4)
  const blob = readAll(everything).toString('latin1').toLowerCase()
  // the search can see things: the database's own schema text is in there
  expect(blob.includes('create table')).toBe(true)
  for (const needle of NEEDLES) expect(blob.includes(needle), `found "${needle}" on the server's disk`).toBe(false)
  // not even in the same text turned into UTF-16 (how some tools store strings)
  const utf16 = readAll(everything).toString('latin1')
  for (const s of [FOLDER, LEDGER.name, MARKER]) expect(utf16.includes(Buffer.from(s, 'utf16le').toString('latin1'))).toBe(false)
  // the server's log does not carry names either
  const log = server.log().toLowerCase()
  for (const needle of ['zebra', 'zebra-ledger-qx7', 'marker']) expect(log.includes(needle)).toBe(false)
  // a stored piece is not a picture: the PNG signature is nowhere
  for (const p of walk(server.filesDir)) expect(readFileSync(p).subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false)
})

test('the database keeps ids, sizes, extensions and kinds, and nothing a person typed', async ({ admin, server }) => {
  const db = new DatabaseSync(`${server.dataDir}/vault.db`, { readOnly: true })
  try {
    const files = db.prepare('SELECT * FROM files').all() as Record<string, unknown>[]
    const folders = db.prepare('SELECT * FROM folders').all() as Record<string, unknown>[]
    expect(files.length).toBe(3)
    expect(folders.length).toBe(1)
    // no column for a name, and no value that reads like one
    for (const row of [...files, ...folders]) {
      expect(Object.keys(row)).not.toContain('name_plain')
      for (const [k, v] of Object.entries(row)) {
        const text = v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : String(v)
        for (const needle of NEEDLES) expect(text.toLowerCase().includes(needle), `${k} holds "${needle}"`).toBe(false)
      }
    }
    // what the server does know about a file: how big it is (plus 28 bytes per piece), its extension and its kind
    const txt = files.find((f) => f.ext === 'txt')!
    expect(txt.kind).toBe('text')
    expect(Number(txt.size_ct)).toBe(LEDGER.buffer.length + 28)
    const kinds = Object.fromEntries(files.map((f) => [f.ext as string, f.kind]))
    expect(kinds).toEqual({ txt: 'text', md: 'text', png: 'photo' })
    // the member's key material is stored locked: the wrapped master key is not the password or anything readable
    const user = db.prepare('SELECT * FROM users').all() as Record<string, unknown>[]
    expect(JSON.stringify(user, (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v)).toLowerCase()).not.toContain(ADMIN.password.toLowerCase())
  } finally {
    db.close()
  }
  void admin
})

test('a stored piece is only ciphertext: 28 bytes longer than the file, and not the file', async ({ admin }) => {
  const idx = await apiIndex(admin)
  const f = idx.files.find((x) => x.ext === 'txt')!
  const r = await admin.request.get(`/api/files/${f.id}/chunks/0`)
  expect(r.status()).toBe(200)
  const body = await r.body()
  expect(body.length).toBe(LEDGER.buffer.length + 28)
  expect(body.includes(Buffer.from(MARKER))).toBe(false)
  // the meta the server hands out is a locked blob too
  const metaBytes = Buffer.from(f.meta, 'base64url')
  expect(metaBytes.toString('latin1').toLowerCase().includes('zebra')).toBe(false)
})

test('sharing the folder by link (with a password) adds nothing readable: no name, no password, no key', async ({ admin, phone, server }) => {
  await goHome(admin)
  await itemAction(admin, phone, FOLDER, 'Share')
  const dialog = admin.getByRole('dialog', { name: 'Share' })
  await dialog.getByRole('switch', { name: 'Ask for a password' }).click()
  const linkPassword = 'zebra-link-password-QX7'
  await dialog.getByLabel('Password for the link').fill(linkPassword)
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const ready = admin.getByRole('dialog', { name: 'Link ready' })
  const link = await ready.getByLabel('Link').inputValue()
  await ready.getByRole('button', { name: 'Done' }).click()
  const secret = new URL(link).hash.slice(1)
  const everything = readAll([...walk(server.dataDir), ...walk(server.filesDir)]).toString('latin1')
  for (const needle of [...NEEDLES, 'zebra-link-password-qx7']) expect(everything.toLowerCase().includes(needle), `found "${needle}"`).toBe(false)
  for (const s of [secret, Buffer.from(secret, 'base64url').toString('hex'), Buffer.from(secret, 'base64url').toString('base64')]) {
    expect(everything.includes(s), 'the link\'s secret is on the server').toBe(false)
  }
  const db = new DatabaseSync(`${server.dataDir}/vault.db`, { readOnly: true })
  try {
    const rows = [...(db.prepare('SELECT * FROM shares').all() as Record<string, unknown>[]), ...(db.prepare('SELECT * FROM share_items').all() as Record<string, unknown>[])]
    expect(rows.length).toBe(4) // the share and one row per file
    for (const row of rows) {
      for (const [k, v] of Object.entries(row)) {
        const t = v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : String(v)
        for (const needle of NEEDLES) expect(t.toLowerCase().includes(needle), `${k} holds "${needle}"`).toBe(false)
      }
    }
  } finally {
    db.close()
  }
  expect(server.log().includes(secret)).toBe(false)
})

test('a device with the wrong password gets nothing; the right password shows the names', async ({ newPage }) => {
  const { page, context } = await newPage()
  await page.goto('/')
  await signIn(page, { name: ADMIN.name, password: strongPassword() })
  await expect(page.getByText(/tries? left|not right|wrong/i).first()).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  // without a session the server answers nothing about files
  expect((await page.request.get('/api/index?since=0')).status()).toBe(401)
  await signIn(page, ADMIN)
  await expectShell(page)
  await waitForFiles(page)
  await expect(folderItem(page, FOLDER)).toBeVisible()
  await openFolder(page, FOLDER)
  await expect(fileItem(page, LEDGER.name)).toBeVisible()
  await context.close()
})

test('changing the password keeps every file readable: the same master key, re-locked', async ({ admin, newPage, phone }) => {
  const newPassword = strongPassword()
  await admin.goto('/settings')
  await admin.getByRole('button', { name: /Change password/ }).click()
  await admin.getByLabel('Current password').fill(ADMIN.password)
  await admin.getByLabel('New password').fill(newPassword)
  await admin.getByLabel('Type it again').fill(newPassword)
  await admin.getByRole('dialog').getByRole('button', { name: 'Change password' }).click()
  await expect(admin.getByText(/password (was )?changed|Password changed/i).first()).toBeVisible()

  const { page, context } = await newPage()
  await page.goto('/')
  // the old password no longer works
  await signIn(page, ADMIN)
  await expect(page.getByText(/tries? left|not right|wrong/i).first()).toBeVisible()
  await signIn(page, { name: ADMIN.name, password: newPassword })
  await expectShell(page)
  await waitForFiles(page)
  await openFolder(page, FOLDER)
  await expect(fileItem(page, LEDGER.name)).toBeVisible()
  // and the bytes come out the same
  const [d] = await Promise.all([page.waitForEvent('download'), itemAction(page, phone, LEDGER.name, 'Download')])
  expect(sha256(await downloadBytes(d))).toBe(sha256(LEDGER.buffer))
  await context.close()
})
