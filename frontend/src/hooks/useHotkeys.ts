import { useEffect, useLayoutEffect, useRef } from 'react'

export type HotkeyMap = Record<string, (e: KeyboardEvent) => void>

/**
 * Global keyboard shortcuts. Keys are KeyboardEvent.key values ('ArrowLeft', ' ', 'l', '?'),
 * optionally prefixed with 'shift+'. Ignored while typing in inputs / selects.
 */
export function useHotkeys(map: HotkeyMap): void {
  const ref = useRef(map)
  // keep the latest handlers without re-binding the listener (refs are updated after render)
  useLayoutEffect(() => {
    ref.current = map
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName))) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const fn = (e.shiftKey && ref.current[`shift+${key}`]) || ref.current[key]
      if (fn) {
        e.preventDefault()
        fn(e)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause the timeline'],
  ['← / →', 'Step 5 minutes (Shift: 1 hour)'],
  ['L', 'Jump to live (mock / live modes)'],
  ['1 – 5', 'Toggle Sky, Sea, Jamming, Incidents, Coverage'],
  ['J / K', 'Next / previous incident in the feed'],
  ['Esc', 'Close the open card'],
  ['?', 'Show / hide this help'],
]
