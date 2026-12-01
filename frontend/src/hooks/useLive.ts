import { useEffect, useRef, useState } from 'react'
import { wsUrl } from '../api/client'
import { DEMO } from '../api/demo'
import type { Aircraft, Incident, JamCell, Ship, Status } from '../api/types'

export interface LiveSnapshot {
  at: number
  aircraft: Aircraft[]
  ships: Ship[]
}

export interface LiveState {
  connected: boolean
  snapshot: LiveSnapshot | null
  jamming: { start: number; end: number; cells: JamCell[] } | null
  status: Status | null
  /** Incident events in arrival order (newest last); consumers merge them into their lists. */
  events: { event: string; incident: Incident }[]
}

/**
 * WebSocket connection to /ws/live with automatic reconnect.
 * The backend pushes: status, snapshot (aircraft + ships), jamming, incident.
 */
export function useLive(enabled = true): LiveState {
  const [state, setState] = useState<LiveState>({
    connected: false,
    snapshot: null,
    jamming: null,
    status: null,
    events: [],
  })
  const retry = useRef(0)

  useEffect(() => {
    if (!enabled || DEMO) return // the static demo has no server to push from
    let ws: WebSocket | null = null
    let closed = false
    let timer: number | undefined

    const connect = () => {
      ws = new WebSocket(wsUrl('/ws/live'))
      ws.onopen = () => {
        retry.current = 0
        setState((s) => ({ ...s, connected: true }))
      }
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data as string) as { type: string; [k: string]: unknown }
        setState((s) => {
          switch (msg.type) {
            case 'snapshot':
              return { ...s, snapshot: msg as unknown as LiveSnapshot }
            case 'jamming':
              return { ...s, jamming: msg as unknown as LiveState['jamming'] }
            case 'status':
              return { ...s, status: msg.status as Status }
            case 'incident':
              return {
                ...s,
                events: [...s.events.slice(-199), { event: msg.event as string, incident: msg.incident as Incident }],
              }
            default:
              return s
          }
        })
      }
      ws.onclose = () => {
        setState((s) => ({ ...s, connected: false }))
        if (closed) return
        const delay = Math.min(15000, 1000 * 2 ** retry.current++)
        timer = window.setTimeout(connect, delay)
      }
      ws.onerror = () => ws?.close()
    }
    connect()
    return () => {
      closed = true
      window.clearTimeout(timer)
      ws?.close()
    }
  }, [enabled])

  return state
}
