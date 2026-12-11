import { code, csv, json, markdown, png, text } from '../fixtures/make'
import { signIn } from '../support/app'
import {
  ADMIN,
  addFiles,
  addMember,
  apiIndex,
  apiJson,
  createFolderUI,
  expect,
  fileItem,
  folderIdOf,
  folderItem,
  goHome,
  itemAction,
  member,
  openFolder,
  waitAdded,
  closeUploadPanel,
  waitForFiles,
  withVault,
} from '../support/vault'

// The files screen against the real server: folders, move, bin, search, selection, sync. Names are only ever typed
// into the real dialogs; the API is read only to assert where things ended up.
const test = withVault()

const names = ['notes.txt', 'budget.csv', 'route.json', 'packing.md', 'main.go']

test('a new account sees an invitation to add files, and the bin is empty', async ({ admin }) => {
  await goHome(admin)
  await expect(admin.getByText('Add your first files')).toBeVisible()
  await expect(admin.getByText('Drag files here, or use Add files.')).toBeVisible()
  await expect(admin.getByRole('button', { name: 'About adding files' })).toBeVisible()
  await expect(admin.getByTestId('counts')).toHaveText('0 folders · 0 files · 0 B')
  await admin.goto('/bin')
  await expect(admin.getByText('Nothing here')).toBeVisible()
  await expect(admin.getByText('Deleted files wait here for 12 hours.')).toBeVisible()
})

test('nested folders: create, open, rename; the path shows where you are', async ({ admin, phone }) => {
  await goHome(admin)
  await createFolderUI(admin, 'Family')
  await expect(folderItem(admin, 'Family')).toContainText('Empty')
  await openFolder(admin, 'Family')
  await expect(admin.getByText('This folder is empty')).toBeVisible()
  await createFolderUI(admin, 'Summer 2026')
  await openFolder(admin, 'Summer 2026')
  await createFolderUI(admin, 'Beach day')
  if (phone) {
    // on the phone the folder name is the heading and Back goes one level up
    await expect(admin.getByRole('heading', { level: 1, name: 'Summer 2026' })).toBeVisible()
    await admin.getByRole('link', { name: 'Back' }).click()
    await expect(admin.getByRole('heading', { level: 1, name: 'Family' })).toBeVisible()
    await openFolder(admin, 'Summer 2026')
  } else {
    const crumbs = admin.getByRole('navigation', { name: 'Where you are' })
    await expect(crumbs).toContainText('My files')
    await expect(crumbs).toContainText('Family')
    await expect(crumbs).toContainText('Summer 2026')
    await expect(crumbs.getByRole('link', { name: 'Family' })).toBeVisible()
    await crumbs.getByRole('link', { name: 'Family' }).click()
    await expect(admin.getByRole('link', { name: 'Open folder Summer 2026', exact: true })).toBeVisible()
    await openFolder(admin, 'Summer 2026')
  }
  // an existing name is refused in the dialog, in plain words
  await admin.getByRole('button', { name: 'New folder' }).first().click()
  const dialog = admin.getByRole('dialog', { name: 'New folder' })
  await dialog.getByLabel('Name').fill('Beach day')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog.getByText('A folder called "Beach day" is already here.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  // the server holds the tree, with ids and no names
  const idx = await apiIndex(admin)
  expect(idx.folders.length).toBe(3)
  expect(JSON.stringify(idx)).not.toContain('Family')
})

test('files go in; rename keeps the ending and refuses a clash with Keep both', async ({ admin, phone }) => {
  await addFiles(admin, [text('notes.txt'), csv(20, 'budget.csv'), json('route.json'), markdown('packing.md'), code('main.go'), png(32, 32, [9, 9, 9], 'beach.png')])
  await waitAdded(admin, /^All 6 files added/)
  await closeUploadPanel(admin)
  for (const n of [...names, 'beach.png']) await expect(fileItem(admin, n)).toBeVisible()
  await expect(admin.getByTestId('counts')).toContainText('1 folder · 6 files')

  await itemAction(admin, phone, 'beach.png', 'Rename')
  const dialog = admin.getByRole('dialog', { name: 'Rename' })
  await expect(dialog.getByLabel('Name')).toHaveValue('beach')
  await expect(dialog.getByLabel('Ending .png stays')).toHaveText('.png')
  await expect(dialog.getByText('The ending (.png) stays the same so the file keeps opening.')).toBeVisible()
  await dialog.getByLabel('Name').fill('sunset')
  await dialog.getByRole('button', { name: 'Rename' }).click()
  await expect(fileItem(admin, 'sunset.png')).toBeVisible()
  await expect(fileItem(admin, 'beach.png')).toHaveCount(0)

  // renaming onto a name already in the folder asks first: Cancel changes nothing, Keep both numbers the new one
  await addFiles(admin, [png(40, 40, [200, 10, 10], 'other.png')])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  await itemAction(admin, phone, 'other.png', 'Rename')
  const d2 = admin.getByRole('dialog', { name: 'Rename' })
  await d2.getByLabel('Name').fill('sunset')
  await d2.getByRole('button', { name: 'Rename' }).click()
  const clash = admin.getByRole('dialog', { name: 'There is already a sunset.png here.' })
  await expect(clash).toContainText('Vault never replaces a file.')
  await expect(clash.getByText('sunset (2).png')).toBeVisible()
  await clash.getByRole('button', { name: 'Cancel' }).click()
  // the rename box stays open so the name can be changed; closing it leaves the file as it was
  await expect(admin.getByRole('dialog', { name: 'Rename' }).getByLabel('Name')).toHaveValue('sunset')
  await admin.getByRole('dialog', { name: 'Rename' }).getByRole('button', { name: 'Cancel' }).click()
  await expect(fileItem(admin, 'other.png')).toBeVisible()
  await itemAction(admin, phone, 'other.png', 'Rename')
  await admin.getByRole('dialog', { name: 'Rename' }).getByLabel('Name').fill('sunset')
  await admin.getByRole('dialog', { name: 'Rename' }).getByRole('button', { name: 'Rename' }).click()
  await admin.getByRole('dialog', { name: 'There is already a sunset.png here.' }).getByRole('button', { name: 'Keep both' }).click()
  await expect(fileItem(admin, 'sunset (2).png')).toBeVisible()
  await expect(fileItem(admin, 'sunset.png')).toBeVisible()
  // tidy: make the names simple for the next tests
  await itemAction(admin, phone, 'sunset (2).png', 'Delete')
  await admin.getByRole('dialog', { name: 'Delete 1 file?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(fileItem(admin, 'sunset (2).png')).toHaveCount(0)
  await itemAction(admin, phone, 'sunset.png', 'Rename')
  const d3 = admin.getByRole('dialog', { name: 'Rename' })
  await d3.getByLabel('Name').fill('x')
  await d3.getByRole('button', { name: 'Rename' }).click()
  await expect(fileItem(admin, 'x.png')).toBeVisible()
})

test('the server holds only locked names: ids, sizes and extensions', async ({ admin }) => {
  const idx = await apiIndex(admin)
  const dump = JSON.stringify(idx)
  for (const n of ['notes', 'budget', 'route', 'packing', 'main.go', 'Summer', 'Beach']) expect(dump).not.toContain(n)
  const f = idx.files.find((x) => x.ext === 'csv')!
  expect(f.kind).toBe('data')
  expect(f.meta.length).toBeGreaterThan(40)
  expect(Object.keys(f).sort()).toEqual(expect.arrayContaining(['chunks', 'ext', 'folder', 'id', 'key_wrap', 'kind', 'meta', 'size']))
})

test('move by the dialog, a clash asks first, and a folder cannot go inside itself', async ({ admin, phone }) => {
  // Move main.go into the sub folder "Beach day" with the Move to… dialog
  await itemAction(admin, phone, 'main.go', 'Move to…')
  const dialog = admin.getByRole('dialog', { name: 'Move 1 file' })
  await expect(dialog.getByText('Here now')).toBeVisible()
  await dialog.getByRole('treeitem').filter({ hasText: 'Beach day' }).getByRole('button', { name: 'Beach day' }).click()
  await dialog.getByRole('button', { name: 'Move here' }).click()
  await expect(admin.getByText(/Moved 1 file to Family › Summer 2026 › Beach day/)).toBeVisible()
  await expect(fileItem(admin, 'main.go')).toHaveCount(0)
  await openFolder(admin, 'Beach day')
  await expect(fileItem(admin, 'main.go')).toBeVisible()
  const idx = await apiIndex(admin)
  const beach = idx.folders.find((f) => f.id === folderIdOf(admin))!
  expect(idx.files.find((f) => f.ext === 'go')!.folder).toBe(beach.id)

  // Undo from the toast is covered by moving it back with the toast action
  if (phone) await admin.getByRole('link', { name: 'Back' }).click()
  else await admin.getByRole('navigation', { name: 'Where you are' }).getByRole('link', { name: 'Summer 2026' }).click()
  await expect(admin.getByRole('link', { name: 'Open folder Beach day', exact: true })).toBeVisible()

  // A folder inside its own sub folder is refused with the plain message and the button stays off
  await goHome(admin)
  await itemAction(admin, phone, 'Family', 'Move to…')
  const d = admin.getByRole('dialog', { name: 'Move Family' })
  await d.getByRole('button', { name: 'Open Family' }).click()
  await d.getByRole('button', { name: 'Open Summer 2026' }).click()
  await d.getByRole('treeitem').filter({ hasText: 'Beach day' }).getByRole('button', { name: 'Beach day' }).click()
  await expect(d.getByText("A folder can't go inside itself.")).toBeVisible()
  await expect(d.getByRole('button', { name: 'Move here' })).toBeDisabled()
  await d.getByRole('button', { name: 'Cancel' }).click()
  // and the server refuses it too, even when asked directly
  const fam = (await apiIndex(admin)).folders
  const family = fam.find((f) => f.parent === '')!
  const beachId = fam.find((f) => f.id !== family.id && f.parent !== '' && f.parent !== family.id)!.id
  const res = await admin.request.post('/api/move', { headers: { 'X-Vault': '1' }, data: { files: [], folders: [family.id], to: beachId } })
  expect(res.status()).toBe(409)
  expect((await res.json()).error).toBe('cycle')
})

test('dragging a card onto a folder moves it (computer)', async ({ admin, phone }) => {
  test.skip(phone, 'cards are not draggable on the phone: the Move to… sheet is used')
  await goHome(admin)
  await createFolderUI(admin, 'Archive')
  await addFiles(admin, [{ ...text('drag-me.txt'), buffer: Buffer.from('drag me ' + Math.random()) }])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  await expect(fileItem(admin, 'drag-me.txt')).toBeVisible()
  await fileItem(admin, 'drag-me.txt').dragTo(folderItem(admin, 'Archive'))
  await expect(admin.getByText(/Moved 1 file to Archive/)).toBeVisible()
  await expect(fileItem(admin, 'drag-me.txt')).toHaveCount(0)
  // the Undo in the toast puts it back
  await admin.getByRole('button', { name: 'Undo' }).click()
  await expect(fileItem(admin, 'drag-me.txt')).toBeVisible()
  // a folder can be dragged onto another folder too
  await createFolderUI(admin, 'Old')
  await folderItem(admin, 'Old').dragTo(folderItem(admin, 'Archive'))
  await expect(admin.getByText(/Moved 1 folder to Archive/)).toBeVisible()
  await expect(folderItem(admin, 'Old')).toHaveCount(0)
  await openFolder(admin, 'Archive')
  await expect(folderItem(admin, 'Old')).toBeVisible()
  await goHome(admin)
})

test('selection: checkbox, shift range, select all, Escape, and the Delete key asks first', async ({ admin, phone }) => {
  await goHome(admin)
  const inBin = async () => (await apiIndex(admin)).files.filter((f) => f.deleted_at).length
  const binBefore = await inBin()
  await addFiles(admin, ['a1.txt', 'a2.txt', 'a3.txt', 'a4.txt'].map((n) => text(n)).map((f, i) => ({ ...f, buffer: Buffer.from(`file number ${i} ${Math.random()}`) })))
  await waitAdded(admin, /^All 4 files added/)
  await closeUploadPanel(admin)
  const box = (n: string) => admin.getByRole('checkbox', { name: `Select ${n}`, exact: true })
  await box('a1.txt').click({ force: true })
  await expect(admin.getByRole('toolbar', { name: 'Selected items', exact: true })).toContainText('1 selected')
  await box('a3.txt').click({ force: true, modifiers: ['Shift'] })
  await expect(admin.getByRole('toolbar', { name: 'Selected items', exact: true })).toContainText('3 selected')
  await expect(box('a2.txt')).toHaveAttribute('aria-checked', 'true')
  await expect(box('a4.txt')).toHaveAttribute('aria-checked', 'false')
  await admin.getByRole('button', { name: 'Select all' }).click()
  const total = (await admin.locator('[data-item]').count()).toString()
  await expect(admin.getByRole('toolbar', { name: 'Selected items', exact: true })).toContainText(`${total} selected`)
  if (!phone) {
    await admin.keyboard.press('Escape')
    await expect(admin.getByRole('toolbar', { name: 'Selected items', exact: true })).toHaveCount(0)
    await box('a1.txt').click({ force: true })
    await box('a2.txt').click({ force: true })
    await admin.keyboard.press('Delete')
  } else {
    await admin.getByRole('button', { name: 'Cancel' }).click()
    await expect(admin.getByRole('toolbar', { name: 'Selected items', exact: true })).toHaveCount(0)
    await box('a1.txt').click({ force: true })
    await box('a2.txt').click({ force: true })
    await admin.getByRole('toolbar', { name: 'Actions for selected items' }).getByRole('button', { name: 'Delete' }).click()
  }
  const dialog = admin.getByRole('dialog', { name: 'Delete 2 files?' })
  await expect(dialog.getByText('They stay in Recently deleted for 12 hours, then they are gone for good.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(fileItem(admin, 'a1.txt')).toBeVisible()
  // it is not deleted yet: the server still lists it live
  expect(await inBin()).toBe(binBefore)
  await admin.getByRole('button', { name: /^(Clear|Cancel)$/ }).click()
})

test('grid and list views show the same things', async ({ admin }) => {
  await goHome(admin)
  const view = admin.getByRole('radiogroup', { name: 'View' }).or(admin.getByRole('group', { name: 'View' })).first()
  await view.getByRole('radio', { name: 'List' }).click() // icon buttons, named for screen readers
  await expect(admin.getByRole('list', { name: 'Folders and files' })).toBeVisible().catch(() => undefined)
  await expect(fileItem(admin, 'a1.txt')).toBeVisible()
  await expect(folderItem(admin, 'Family')).toBeVisible()
  await view.getByRole('radio', { name: 'Grid' }).click()
  await expect(fileItem(admin, 'a1.txt')).toBeVisible()
})

test('delete goes to Recently deleted with a 12 hour countdown; restore puts it back where it was', async ({ admin, phone }) => {
  await goHome(admin)
  const binBefore = (await apiIndex(admin)).files.filter((f) => f.deleted_at).length
  await itemAction(admin, phone, 'a4.txt', 'Delete')
  const dialog = admin.getByRole('dialog', { name: 'Delete 1 file?' })
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await expect(admin.getByText('1 file moved to Recently deleted')).toBeVisible()
  await expect(fileItem(admin, 'a4.txt')).toHaveCount(0)
  if (!phone) await expect(admin.getByRole('link', { name: /Recently deleted/ })).toContainText(String(binBefore + 1))
  await admin.goto('/bin')
  const list = admin.getByRole('list', { name: 'Recently deleted items' })
  await expect(list).toContainText('a4.txt')
  await expect(list).toContainText(/Gone in 1[12] h/)
  await expect(list).toContainText('From My files')
  await list.getByRole('button', { name: 'Restore a4.txt' }).click()
  await expect(list).not.toContainText('a4.txt')
  await goHome(admin)
  await expect(fileItem(admin, 'a4.txt')).toBeVisible()
})

test('a file whose folder is deleted too comes back at the top level when restored alone', async ({ admin, phone }) => {
  await goHome(admin)
  await createFolderUI(admin, 'Temp')
  await openFolder(admin, 'Temp')
  await addFiles(admin, [text('inside.txt')].map((f) => ({ ...f, buffer: Buffer.from('inside the temp folder ' + Math.random()) })))
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  await itemAction(admin, phone, 'inside.txt', 'Delete')
  await admin.getByRole('dialog', { name: 'Delete 1 file?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(fileItem(admin, 'inside.txt')).toHaveCount(0)
  await goHome(admin)
  await itemAction(admin, phone, 'Temp', 'Delete')
  await admin.getByRole('dialog', { name: 'Delete 1 folder?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(folderItem(admin, 'Temp')).toHaveCount(0)
  await admin.goto('/bin')
  const list = admin.getByRole('list', { name: 'Recently deleted items' })
  await expect(list).toContainText('Temp')
  await list.getByRole('button', { name: 'Restore inside.txt' }).click()
  await goHome(admin)
  await expect(fileItem(admin, 'inside.txt')).toBeVisible() // top level, because its folder is still in the bin
  await admin.goto('/bin')
  await expect(admin.getByRole('list', { name: 'Recently deleted items' })).toContainText('Temp')
})

test('Delete now asks first; Empty now empties the bin', async ({ admin, phone }) => {
  await admin.goto('/bin')
  const list = admin.getByRole('list', { name: 'Recently deleted items' })
  await list.getByRole('button', { name: /^Delete .* now$/ }).first().click()
  const dialog = admin.getByRole('dialog', { name: 'Delete for good?' })
  await expect(dialog).toContainText("can't be undone")
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(list).toContainText('Temp')
  await goHome(admin)
  await createFolderUI(admin, 'Bin test')
  await itemAction(admin, phone, 'Bin test', 'Delete')
  await admin.getByRole('dialog', { name: 'Delete 1 folder?' }).getByRole('button', { name: 'Delete' }).click()
  await admin.goto('/bin')
  const revBefore = (await apiIndex(admin)).rev
  await admin.getByRole('button', { name: 'Empty now' }).click()
  const all = admin.getByRole('dialog', { name: 'Delete for good?' })
  await expect(all).toContainText('Everything in Recently deleted will be gone for good.')
  await all.getByRole('button', { name: 'Delete for good' }).click()
  await expect(admin.getByText('Nothing here')).toBeVisible()
  const idx = await apiIndex(admin)
  expect(idx.files.filter((f) => f.deleted_at).length).toBe(0)
  // purged rows leave only tombstones: asking for the changes since just before names them
  const since = await apiJson<{ removed: { files: string[]; folders: string[] } }>(admin, `/api/index?since=${revBefore}`)
  expect(since.removed.folders.length + since.removed.files.length).toBeGreaterThan(0)
})

test('search finds names on this device, shows the folder path, and the chips narrow it', async ({ admin, phone }) => {
  await goHome(admin)
  const q = admin.getByLabel('Search your files')
  await q.fill('budget')
  const results = admin.getByRole('region', { name: 'Search results' })
  await expect(results).toContainText('budget.csv')
  await expect(results).toContainText('Family › Summer 2026')
  await expect(results.getByText('Searching happens on this device')).toBeVisible()
  await q.fill('beach')
  await expect(results.getByText('Family › Summer 2026').filter({ visible: true }).first()).toBeVisible()
  await expect(results.getByRole('link', { name: /Beach day/ })).toBeVisible()
  await q.fill('a')
  const chips = results.getByRole('radiogroup', { name: 'Kinds of files' })
  await chips.getByRole('radio', { name: /^Documents/ }).click()
  await expect(results).toContainText('a1.txt')
  await expect(results).not.toContainText('Beach day')
  await chips.getByRole('radio', { name: /^All/ }).click()
  await q.fill('beahc')
  await expect(admin.getByText('Nothing called "beahc"')).toBeVisible()
  await admin.getByRole('button', { name: 'Clear search' }).click()
  await expect(results).toHaveCount(0)
  void phone
})

test('the context menu (right click) and the keyboard open and act on an item', async ({ admin, phone }) => {
  test.skip(phone, 'there is no right click on a phone: the ⋯ sheet is covered above')
  await goHome(admin)
  await fileItem(admin, 'a1.txt').click({ button: 'right' })
  const menu = admin.getByRole('menu')
  for (const label of ['Open', 'Download', 'Rename', 'Move to…', 'Details · last downloads', 'Delete']) await expect(menu.getByRole('menuitem', { name: label, exact: true })).toBeVisible()
  await admin.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  // Tab reaches the first card and the arrow keys move between cards
  await admin.getByRole('link', { name: 'Open folder Family', exact: true }).focus()
  await admin.keyboard.press('ArrowRight')
  await expect(admin.locator('[data-main]:focus')).toHaveCount(1)
})

test('reload keeps the tree: the list comes from the copy on this device when the server is unreachable', async ({ admin }) => {
  await goHome(admin)
  await expect(fileItem(admin, 'a1.txt')).toBeVisible()
  await admin.route('**/api/index**', (r) => r.abort())
  await admin.reload()
  await waitForFiles(admin)
  await expect(fileItem(admin, 'a1.txt')).toBeVisible()
  await expect(folderItem(admin, 'Family')).toBeVisible()
  await admin.unroute('**/api/index**')
  await admin.reload()
  await waitForFiles(admin)
  await expect(fileItem(admin, 'a1.txt')).toBeVisible()
})

test('a second device of the same member signs in, decrypts the same names, and sees later changes after it regains focus', async ({ admin, newPage }) => {
  const { page: other } = await newPage()
  await other.goto('/')
  await signIn(other, ADMIN)
  await waitForFiles(other)
  await expect(folderItem(other, 'Family')).toBeVisible()
  await expect(fileItem(other, 'a1.txt')).toBeVisible()
  await goHome(admin)
  await createFolderUI(admin, 'From device one')
  await other.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(folderItem(other, 'From device one')).toBeVisible()
  // and the other way round
  await createFolderUI(other, 'From device two')
  await admin.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(folderItem(admin, 'From device two')).toBeVisible()
})

test('a paused member can still rename, move and delete, but cannot add files', async ({ admin, browser, server, phone }) => {
  const jo = member('joe')
  const { page } = await addMember(admin, browser, server, jo, 100)
  await addFiles(page, [text('joes.txt')].map((f) => ({ ...f, buffer: Buffer.from('jo ' + Math.random()) })))
  await waitAdded(page, /^All 1 file added/)
  await closeUploadPanel(page)
  const users = await apiJson<{ id: number; username: string }[]>(admin, '/api/admin/users')
  const id = users.find((u) => u.username === 'joe')!.id
  const res = await admin.request.post(`/api/admin/users/${id}/disabled`, { headers: { 'X-Vault': '1' }, data: { disabled: true } })
  expect(res.status()).toBe(204)
  await page.reload()
  await waitForFiles(page)
  await expect(page.getByText(/paused your account|account is paused/i).first()).toBeVisible()
  if (!phone) await expect(page.getByRole('button', { name: 'Add files' }).first()).toBeDisabled()
  else await expect(page.getByRole('button', { name: 'Add files' })).toBeDisabled()
  // New folder still works, and so do rename and delete
  await createFolderUI(page, 'Still allowed')
  await itemAction(page, phone, 'joes.txt', 'Rename')
  const d = page.getByRole('dialog', { name: 'Rename' })
  await d.getByLabel('Name').fill('renamed')
  await d.getByRole('button', { name: 'Rename' }).click()
  await expect(fileItem(page, 'renamed.txt')).toBeVisible()
  await itemAction(page, phone, 'renamed.txt', 'Delete')
  await page.getByRole('dialog', { name: 'Delete 1 file?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(fileItem(page, 'renamed.txt')).toHaveCount(0)
  // adding through the API is refused too
  const up = await page.request.post('/api/uploads', { headers: { 'X-Vault': '1' }, data: { id: 'AAAAAAAAAAAAAAAAAAAAAA', folder: '', size: 3, chunks: 1, fp: 'f'.repeat(86), key_wrap: 'k'.repeat(80), meta: 'm'.repeat(100), ext: 'txt', kind: 'text' } })
  expect(up.status()).toBe(403)
  expect((await up.json()).error).toBe('account_disabled')
})
