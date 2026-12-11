import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// The theme's own names (styles/theme.css), so `rounded-control` replaces `rounded-full` and `text-small` replaces
// `text-label` instead of both being kept and the stylesheet order deciding.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ['tip', 'chip', 'icon', 'control', 'tile', 'panel', 'sheet', 'dialog'],
      text: ['display', 'title', 'heading', 'numeral', 'body-lg', 'body', 'label', 'small', 'caption'],
      shadow: ['glass', 'float', 'primary', 'gold', 'photo'],
      spacing: ['control', 'control-sm', 'control-lg', 'rail', 'icon', 'icon-tile'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
