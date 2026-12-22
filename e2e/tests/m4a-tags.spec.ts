import { execFileSync } from 'node:child_process'
import { expect, member, setUpAdmin, withServer } from '../support/app'
import { addFiles, setSmallerPref } from '../support/media'
import * as more from '../fixtures/more'

const test = withServer()
const admin = member('louis')

/** Four minutes, about 4 MB, with a cover. `first`: the details stand before the sound (iTunes), else after it (many converters). */
const song = (name: string, first: boolean) =>
  more.cachedPath(`${name}.m4a`, (out) => {
    const cover = more.cachedPath('cover-600.jpg', (jpg) => {
      execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=600x600:rate=1:duration=1', '-frames:v', '1', jpg], { stdio: 'ignore' })
    })
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'anoisesrc=duration=240:amplitude=0.3', '-i', cover, '-map', '0:a', '-map', '1:v', '-ac', '2', '-c:a', 'aac', '-b:a', '128k', '-c:v', 'copy', '-disposition:v', 'attached_pic', '-metadata', `title=Title ${name}`, '-metadata', 'artist=Test Artist', ...(first ? ['-movflags', '+faststart'] : []), out],
      { stdio: 'ignore' },
    )
  })

// Only the start of a song is read for its tags. An M4A cut there used to give none: no title, no artist, no cover.
test('a long M4A shows its title, artist and cover, wherever its details stand in the file', async ({ page, server }) => {
  test.skip(!more.hasFfmpeg, 'needs ffmpeg')
  test.setTimeout(120_000)
  await setSmallerPref(page, 'keep')
  await setUpAdmin(page, server, admin)
  await addFiles(page, [song('front', true), song('back', false)])
  await page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).first().getByRole('link', { name: 'Music', exact: true }).click()
  for (const name of ['front', 'back']) {
    await page.getByRole('button', { name: `Play Title ${name}` }).click()
    const metadata = () => page.evaluate(() => ({ title: navigator.mediaSession?.metadata?.title, artist: navigator.mediaSession?.metadata?.artist, covers: navigator.mediaSession?.metadata?.artwork.length }))
    await expect.poll(metadata, { timeout: 20_000 }).toEqual({ title: `Title ${name}`, artist: 'Test Artist', covers: 1 })
  }
})
