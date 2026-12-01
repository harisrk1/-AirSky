import { useMemo } from 'react'
import { DEMO } from '../api/demo'
import type { Incident, Mode } from '../api/types'
import { SPEEDS, type Timeline as TL } from '../hooks/useTimeline'
import { fmtDate, fmtTime } from '../lib/format'
import { INCIDENT_COLOR } from '../lib/theme'

interface Props {
  tl: TL
  mode: Mode | undefined
  incidents: Incident[]
  onPickIncident: (i: Incident) => void
}

const SPEED_LABEL: Record<number, string> = { 1: '1×', 10: '10×', 60: '1 min/s', 300: '5 min/s', 900: '15 min/s' }

/** Bottom timeline: scrub, play/pause, speed, jump to live, incident tick marks. */
export default function Timeline({ tl, mode, incidents, onPickIncident }: Props) {
  const { range, cursor } = tl
  const ticks = useMemo(() => {
    if (!range) return []
    const [a, b] = range
    const span = b - a || 1
    return incidents
      .filter((i) => i.end >= a && i.start <= b)
      .map((i) => ({
        i,
        left: Math.max(0, (i.start - a) / span) * 100,
        width: Math.max(0.25, ((Math.min(i.end, b) - Math.max(i.start, a)) / span) * 100),
      }))
  }, [incidents, range])

  const hourMarks = useMemo(() => {
    if (!range) return []
    const [a, b] = range
    const span = b - a
    const stepH = span > 3 * 86400_000 ? 24 : span > 36 * 3600_000 ? 6 : span > 12 * 3600_000 ? 3 : 1
    const step = stepH * 3600_000
    const out: { left: number; label: string }[] = []
    // align to whole hours in PKT (UTC+5)
    const offset = 5 * 3600_000
    for (let t = Math.ceil((a + offset) / step) * step - offset; t <= b; t += step) {
      out.push({ left: ((t - a) / span) * 100, label: stepH >= 24 ? fmtDate(t) : fmtTime(t) })
    }
    return out
  }, [range])

  if (!range || cursor === null) {
    return (
      <div className="panel pointer-events-auto px-4 py-3 font-mono text-xs text-slate-500">
        Waiting for data…
      </div>
    )
  }

  const [a, b] = range
  const isLiveMode = (mode === 'live' || mode === 'mock') && !DEMO

  return (
    <div className="panel pointer-events-auto px-3 pb-2 pt-2 sm:px-4">
      <div className="flex items-center gap-2 sm:gap-3">
        <button
          onClick={tl.togglePlay}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-sky/40 bg-sky/10 text-sky hover:bg-sky/20"
          title={tl.playing ? 'Pause' : 'Play'}
          aria-label={tl.playing ? 'Pause' : 'Play'}
        >
          {tl.playing ? (
            <svg width="12" height="12" viewBox="0 0 12 12"><rect x="2" y="1" width="3" height="10" fill="currentColor" /><rect x="7" y="1" width="3" height="10" fill="currentColor" /></svg>
          ) : (
            <svg width="12" height="12" viewBox="0 0 12 12"><path d="M3 1l8 5-8 5z" fill="currentColor" /></svg>
          )}
        </button>

        <select
          value={tl.speed}
          onChange={(e) => tl.setSpeed(Number(e.target.value))}
          className="rounded border border-ink-600 bg-ink-850 px-1 py-1 font-mono text-[11px] text-slate-300"
          title="Playback speed"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {SPEED_LABEL[s]}
            </option>
          ))}
        </select>

        <div className="relative flex-1">
          {/* incident ticks */}
          <div className="pointer-events-none absolute inset-x-0 -top-0.5 h-1.5">
            {ticks.map(({ i, left, width }) => (
              <span
                key={i.id}
                className="absolute top-0 h-1.5 rounded-sm opacity-80"
                style={{ left: `${left}%`, width: `${width}%`, background: INCIDENT_COLOR[i.type] }}
              />
            ))}
          </div>
          <input
            type="range"
            className="timeline relative z-10 mt-2"
            min={a}
            max={b}
            step={1000}
            value={Math.min(Math.max(cursor, a), b)}
            onChange={(e) => tl.setCursor(Number(e.target.value))}
            aria-label="Time"
          />
          <div className="mt-1 flex justify-between font-mono text-[9px] text-slate-500 sm:hidden">
            <span>{fmtTime(a)}</span>
            <span>{fmtTime(b)}</span>
          </div>
          <div className="relative mt-1 hidden h-3 sm:block">
            {hourMarks.map((m) => (
              <span
                key={m.left}
                className="absolute -translate-x-1/2 font-mono text-[9px] text-slate-500"
                style={{ left: `${m.left}%` }}
              >
                {m.label}
              </span>
            ))}
          </div>
          {/* clickable incident markers for quick jumps (wide screens) */}
          <div className="absolute inset-x-0 top-0 hidden h-2 sm:block">
            {ticks
              .filter((t) => t.i.type === 'cross_domain' || t.i.type === 'emergency')
              .map(({ i, left }) => (
                <button
                  key={`b-${i.id}`}
                  title={i.title}
                  onClick={() => onPickIncident(i)}
                  className="absolute -top-2 z-20 h-3 w-3 -translate-x-1/2 rotate-45 border border-white/70"
                  style={{ left: `${left}%`, background: INCIDENT_COLOR[i.type] }}
                />
              ))}
          </div>
        </div>

        {isLiveMode && (
          <button
            onClick={tl.goLive}
            className={`shrink-0 rounded border px-2 py-1 font-mono text-[10px] font-bold tracking-widest ${
              tl.live ? 'border-danger/60 bg-danger/15 text-danger' : 'border-ink-600 text-slate-400 hover:text-slate-200'
            }`}
            title="Jump to now"
          >
            ● LIVE
          </button>
        )}
      </div>
    </div>
  )
}
