import { useCallback, useEffect, useState, type HTMLAttributes, type Ref } from 'react'
import { cn } from './cn'

/** True where CSS scroll-driven animations exist: the stylesheet then fades the edges by itself. */
function nativeFade(): boolean {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('animation-timeline: scroll()')
}

/**
 * Sets data-fade="top bottom" on a scrolling element: which edges have more content beyond them (the stylesheet fades
 * those). Used where the browser has no scroll-driven animations.
 */
function useEdgeFade(el: HTMLElement | null) {
  useEffect(() => {
    if (!el || nativeFade()) return
    const measure = () => {
      const edges: string[] = []
      if (el.scrollTop > 1) edges.push('top')
      if (el.scrollTop + el.clientHeight < el.scrollHeight - 1) edges.push('bottom')
      el.setAttribute('data-fade', edges.join(' '))
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    resize?.observe(el)
    const mutations = new MutationObserver(measure)
    mutations.observe(el, { childList: true, subtree: true, characterData: true })
    return () => {
      el.removeEventListener('scroll', measure)
      resize?.disconnect()
      mutations.disconnect()
      el.removeAttribute('data-fade')
    }
  }, [el])
}

/**
 * A region that keeps its size and scrolls inside: slim pill scrollbar, and the content FADES out under whatever is
 * pinned above and below instead of being cut. Give it a height (h-48, or flex-1 min-h-0 in a flex column).
 * Where the browser supports scroll-driven animations the fade is pure CSS (top once scrolled, bottom until the
 * end); elsewhere a scroll listener sets the same fades.
 */
export function ScrollArea({ className, ref, ...rest }: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const set = useCallback(
    (node: HTMLDivElement | null) => {
      setEl(node)
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    },
    [ref],
  )
  useEdgeFade(el)
  return <div ref={set} className={cn('v-scroll', className)} {...rest} />
}
