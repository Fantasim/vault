import {
  closeUploadPanel,
  dropPlainFiles,
  dropTree,
  expect,
  fileItem,
  folderItem,
  goHome,
  openFolder,
  waitAdded,
  withVault,
} from '../support/vault'

// Dropping from the desktop: plain files are added straight away; only a real folder asks, in plain words.
const test = withVault()

test('dropping a file adds it at once: no question, no "." folder', async ({ admin, phone }) => {
  test.skip(phone, 'dropping is a computer action')
  await goHome(admin)
  await dropPlainFiles(admin, [{ name: 'boat.txt', bytes: Buffer.from('boat ' + Math.random()) }])
  await expect(admin.getByRole('dialog')).toHaveCount(0)
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  await expect(fileItem(admin, 'boat.txt')).toBeVisible()
  await expect(admin.locator('[data-item]').filter({ hasText: /^\.$/ })).toHaveCount(0)
  await expect(admin.getByText('0 folders')).toBeVisible()
})

test('dropping a file through folder entries also adds it at once', async ({ admin, phone }) => {
  test.skip(phone, 'dropping is a computer action')
  await goHome(admin)
  await dropTree(admin, [{ name: 'lake.txt', bytes: Buffer.from('lake ' + Math.random()) }])
  await expect(admin.getByRole('dialog')).toHaveCount(0)
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  await expect(fileItem(admin, 'lake.txt')).toBeVisible()
})

test('dropping a real folder asks once, in plain words, and keeps its folders', async ({ admin, phone }) => {
  test.skip(phone, 'dropping is a computer action')
  await goHome(admin)
  await dropTree(admin, [
    {
      name: 'Summer 2026',
      children: [
        { name: 'a.txt', bytes: Buffer.from('a ' + Math.random()) },
        { name: 'Beach', children: [{ name: 'b.txt', bytes: Buffer.from('b ' + Math.random()) }] },
      ],
    },
  ])
  const ask = admin.getByRole('dialog', { name: 'Add the folder “Summer 2026” to My files?' })
  await expect(ask).toContainText('It has 1 folder and 2 files')
  await expect(ask).not.toContainText('will be added inside')
  await ask.getByRole('button', { name: 'Add folder' }).click()
  await waitAdded(admin, /^All 2 files added/)
  await closeUploadPanel(admin)
  await openFolder(admin, 'Summer 2026')
  await expect(folderItem(admin, 'Beach')).toBeVisible()
  await expect(fileItem(admin, 'a.txt')).toBeVisible()
})
