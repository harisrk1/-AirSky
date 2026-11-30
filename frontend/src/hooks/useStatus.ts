import { useEffect, useState } from 'react'
import { getJSON } from '../api/client'
import type { PublicConfig, Status } from '../api/types'

/** Backend status (mode, clock, sources) polled every few seconds, plus the public config. */
export function useStatus(pollMs = 4000) {
  const [status, setStatus] = useState<Status | null>(null)
  const [config, setConfig] = useState<PublicConfig | null>(null)
  const [offline, setOffline] = useState(false)

  useEffect(() => {
    let alive = true
    getJSON<PublicConfig>('/api/config')
      .then((c) => alive && setConfig(c))
      .catch(() => alive && setOffline(true))
    const load = () =>
      getJSON<Status>('/api/status')
        .then((s) => {
          if (!alive) return
          setStatus(s)
          setOffline(false)
        })
        .catch(() => alive && setOffline(true))
    load()
    const id = window.setInterval(load, pollMs)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [pollMs])

  return { status, config, offline, setStatus }
}
