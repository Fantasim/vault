import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// The theme's own radius and text sizes (styles/index.css @theme), so `rounded-control` replaces `rounded-full`
// instead of both being kept and the stylesheet order deciding.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ['chip', 'sm', 'control', 'panel', 'dialog'],
      text: ['caption', 'small'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
