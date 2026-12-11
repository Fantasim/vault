import type { Appearance, SmallerPref } from '@/lib/state'

/** What to do with photos and videos when adding them: the words on the segmented control (computer) and in the picker (phone). */
export const SMALLER: { value: SmallerPref; label: string; 'aria-label': string }[] = [
  { value: 'ask', label: 'Ask each time', 'aria-label': 'Ask each time' },
  { value: 'keep', label: 'Keep originals', 'aria-label': 'Always keep originals' },
  { value: 'smaller', label: 'Make smaller', 'aria-label': 'Always make smaller (High)' },
]

/** The value shown under the row's name on a phone */
export const SMALLER_SUB: Record<SmallerPref, string> = {
  ask: 'Ask each time',
  keep: 'Always keep originals',
  smaller: 'Always make smaller (High)',
}

export const APPEARANCE: { value: Appearance; label: string }[] = [
  { value: 'device', label: 'Like my device' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
]

export const SMALLER_HELP =
  'Smaller photos and videos save space. You can compare before and after first. Smaller photos keep their date; location and camera details are removed.'
export const PASSWORD_HELP = [
  'Nobody can reset it, not even Louis. Keep it in a password manager or written somewhere safe.',
  'At least 16 characters and Very strong. Four or five unusual words with spaces are easy to type and very hard to guess.',
  'A new password protects new sign-ins. Your files stay locked with the same key, so if you think someone had your old password and a copy of your data, ask Louis to move your files to a new account.',
]

/** Under "Sign in on another device" */
export const DEVICE_LINK_SUB = 'Scan a code with your phone.'
export const OFFLINE_SUB = "Not while you're offline."

/** The dialogs of Settings share one size (the Change password one decides it: three fields and a strength meter). */
export const SETTINGS_DIALOG = 'h-[min(600px,92dvh)]'
