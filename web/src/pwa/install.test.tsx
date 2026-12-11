import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IosInstallSheet } from './IosInstallSheet'
import { installMode, isIosBrowserTab } from './install'

afterEach(cleanup)

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'

describe('isIosBrowserTab', () => {
  it('is true for iPhone and iPad in a Safari tab', () => {
    expect(isIosBrowserTab({ userAgent: IPHONE }, false)).toBe(true)
    expect(isIosBrowserTab({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)' }, false)).toBe(true)
  })
  it('is true for an iPad that calls itself a Mac (it has a touch screen)', () => {
    expect(isIosBrowserTab({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 5 }, false)).toBe(true)
  })
  it('is false for a real Mac, for Android, and once Vault is already on the Home Screen', () => {
    expect(isIosBrowserTab({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 0 }, false)).toBe(false)
    expect(isIosBrowserTab({ userAgent: ANDROID }, false)).toBe(false)
    expect(isIosBrowserTab({ userAgent: IPHONE }, true)).toBe(false)
  })
})

describe('installMode', () => {
  it('knows what to offer', () => {
    expect(installMode({ installed: true, prompt: null }, true)).toBe('installed')
    expect(installMode({ installed: false, prompt: () => undefined }, false)).toBe('prompt')
    expect(installMode({ installed: false, prompt: null }, true)).toBe('ios-manual')
    expect(installMode({ installed: false, prompt: null }, false)).toBe('unavailable')
  })
})

describe('IosInstallSheet', () => {
  it('shows the three steps in plain words', async () => {
    render(<IosInstallSheet open onOpenChange={() => undefined} />)
    expect(await screen.findByRole('heading', { name: 'Add Vault to your Home Screen' })).toBeTruthy()
    expect(screen.getByText('It opens full screen, like an app.')).toBeTruthy()
    expect(screen.getByText(/Tap the Share button/)).toBeTruthy()
    expect(screen.getByText('Add to Home Screen')).toBeTruthy()
    expect(screen.getByText('Add')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Share' })).toBeTruthy()
  })

  it('closes with "Not now"', async () => {
    const onOpenChange = vi.fn()
    const user = userEvent.setup()
    render(<IosInstallSheet open onOpenChange={onOpenChange} />)
    await user.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
