import { useEffect, useRef, useState } from 'react'
import { getJSON } from '../api/client'

export interface FetchState<T> {
  data: T | null
  error: string | null
  loading: boolean
}

/**
 * Fetch JSON whenever `params` change, debounced, cancelling stale requests.
 * Pass `enabled = false` to pause (e.g. while the WebSocket provides live data).
 */
export function useFetch<T>(
  path: string | null,
  params: Record<string, string | number | boolean | undefined>,
  opts: { debounceMs?: number; enabled?: boolean; refreshMs?: number } = {},
): FetchState<T> {
  const { debounceMs = 150, enabled = true, refreshMs } = opts
  const [state, setState] = useState<FetchState<T>>({ data: null, error: null, loading: false })
  const key = JSON.stringify(params)
  const [tick, setTick] = useState(0)
  const ctrl = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!refreshMs || !enabled) return
    const id = window.setInterval(() => setTick((t) => t + 1), refreshMs)
    return () => window.clearInterval(id)
  }, [refreshMs, enabled])

  useEffect(() => {
    if (!path || !enabled) return
    const timer = window.setTimeout(() => {
      ctrl.current?.abort()
      const c = new AbortController()
      ctrl.current = c
      setState((s) => ({ ...s, loading: true }))
      getJSON<T>(path, JSON.parse(key) as Record<string, string | number | boolean | undefined>, c.signal)
        .then((data) => setState({ data, error: null, loading: false }))
        .catch((e: unknown) => {
          if ((e as Error).name === 'AbortError') return
          setState((s) => ({ ...s, error: (e as Error).message, loading: false }))
        })
    }, debounceMs)
    return () => window.clearTimeout(timer)
  }, [path, key, enabled, debounceMs, tick])

  return state
}
