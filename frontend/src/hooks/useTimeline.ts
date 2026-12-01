import { useCallback, useEffect, useRef, useState } from 'react'
import { DEMO } from '../api/demo'
import type { Status } from '../api/types'

export const SPEEDS = [1, 10, 60, 300, 900] as const

export interface Timeline {
  /** Time being displayed (epoch ms). */
  cursor: number | null
  /** True when following the live edge ("now"). */
  live: boolean
  playing: boolean
  speed: number
  range: [number, number] | null
  setCursor: (t: number) => void
  goLive: () => void
  togglePlay: () => void
  setSpeed: (s: number) => void
}

/**
 * Timeline state: the moment the map shows, play/pause and playback speed.
 * In live/mock mode it follows "now" until the user scrubs back.
 * In replay mode it starts at the end of the downloaded day.
 */
export function useTimeline(status: Status | null): Timeline {
  const [cursor, setCursorState] = useState<number | null>(null)
  const [live, setLive] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<number>(60)
  const statusRef = useRef(status)
  useEffect(() => {
    statusRef.current = status
  }, [status])

  const range: [number, number] | null =
    status?.data_start && status?.data_end
      ? [status.data_start, Math.max(status.data_end, status.mode === 'replay' ? status.data_end : status.now)]
      : null

  // Static demo: open at the dataset's most interesting moment (chosen by the exporter).
  const opened = useRef(false)

  // Follow the live edge
  useEffect(() => {
    if (!status) return
    const startAt = (status as Status & { start_at?: number }).start_at
    if (DEMO && !opened.current && startAt) {
      opened.current = true
      setLive(false)
      // oxlint-disable-next-line react/set-state-in-effect
      setCursorState(startAt)
      return
    }
    if (live) {
      // (in the static demo "now" is simply the end of the pre-computed data)
      // syncing with an external clock (the backend's "now"), so setting state here is intended
      // oxlint-disable-next-line react/set-state-in-effect
      setCursorState(status.mode === 'replay' ? (status.data_end ?? status.now) : status.now)
    }
  }, [status, live])

  // Between status polls, advance the live cursor smoothly (mock/live only)
  useEffect(() => {
    if (!live || !status || status.mode === 'replay' || DEMO) return
    const t0 = performance.now()
    const base = status.now
    const speedNow = status.sim_speed || 1
    const id = window.setInterval(() => setCursorState(base + (performance.now() - t0) * speedNow), 1000)
    return () => window.clearInterval(id)
  }, [live, status])

  // Playback
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let raf = 0
    const step = (now: number) => {
      const dt = now - last
      last = now
      setCursorState((c) => {
        const st = statusRef.current
        if (c === null || !st) return c
        const end = st.mode === 'replay' ? (st.data_end ?? c) : st.now
        const next = c + dt * speed
        if (next >= end) {
          setPlaying(false)
          if (st.mode !== 'replay') setLive(true)
          return end
        }
        return next
      })
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed])

  const setCursor = useCallback((t: number) => {
    setLive(false)
    setCursorState(t)
  }, [])

  const goLive = useCallback(() => {
    setPlaying(false)
    setLive(true)
  }, [])

  const togglePlay = useCallback(() => {
    setLive(false)
    setPlaying((p) => !p)
  }, [])

  return { cursor, live, playing, speed, range, setCursor, goLive, togglePlay, setSpeed }
}
