import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Track } from '../api/types'
import { TZ_LABEL, fmtAlt, fmtDateTime, fmtTime, num } from '../lib/format'

interface Props {
  track: Track | null
  loading: boolean
  nicThreshold: number
  nacpThreshold: number
  onClose: () => void
}

/** Flight / vessel detail: identity, latest state, and GPS quality (or anomalies) along the track. */
export default function DetailPanel({ track, loading, nicThreshold, nacpThreshold, onClose }: Props) {
  if (!track) {
    return (
      <article className="panel pointer-events-auto w-full p-4 text-sm text-slate-400 sm:w-[380px]">
        {loading ? 'Loading track…' : 'No track data for this period.'}
      </article>
    )
  }
  const last = track.points[track.points.length - 1]
  const isAir = track.kind === 'aircraft'
  const accent = isAir ? '#22d3ee' : '#2dd4bf'
  const chart = track.points
    .filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 300)) === 0)
    .map((p) => ({ ts: p.ts, nic: p.nic ?? null, nacp: p.nac_p ?? null, speed: p.sog ?? p.gs ?? null }))
  const anomalies = track.points.filter((p) => p.flag)

  return (
    <article className="panel pointer-events-auto flex max-h-full w-full flex-col overflow-hidden sm:w-[380px]">
      <header className="border-b border-ink-700 px-4 py-3" style={{ boxShadow: `inset 0 3px 0 ${accent}` }}>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] font-bold uppercase tracking-widest" style={{ color: accent }}>
            {isAir ? '✈ Aircraft' : '⚓ Vessel'}
          </span>
          <button onClick={onClose} className="ml-auto text-slate-500 hover:text-slate-200" aria-label="Close">
            ✕
          </button>
        </div>
        <h2 className="mt-1 font-mono text-lg font-bold text-slate-100">{track.label || track.id}</h2>
        <div className="font-mono text-[11px] text-slate-500">
          {isAir ? `ICAO ${track.id.toUpperCase()}` : `MMSI ${track.id}`} · {track.type || 'type unknown'}
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-sm">
        {last && (
          <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
            {isAir ? (
              <>
                <Stat label="Altitude" value={fmtAlt(last.alt)} />
                <Stat label="Speed" value={num(last.gs, 0, ' kt')} />
                <Stat label="Squawk" value={last.squawk || '—'} warn={['7700', '7600', '7500'].includes(last.squawk ?? '')} />
                <Stat label="NIC" value={num(last.nic)} warn={(last.nic ?? 99) < nicThreshold} />
                <Stat label="NACp" value={num(last.nac_p)} warn={(last.nac_p ?? 99) < nacpThreshold} />
                <Stat label="GPS alt" value={fmtAlt(last.alt_geom)} />
              </>
            ) : (
              <>
                <Stat label="Speed" value={num(last.sog, 1, ' kn')} />
                <Stat label="Last report" value={fmtTime(last.ts)} />
                <Stat label="Reports" value={String(track.points.length)} />
              </>
            )}
          </div>
        )}

        {isAir ? (
          <section>
            <div className="mb-1 flex items-center justify-between">
              <h3 className="label">GPS quality along the track</h3>
              <span className="font-mono text-[10px] text-slate-500">{TZ_LABEL}</span>
            </div>
            {track.first_degraded ? (
              <p className="mb-2 rounded border border-alert/40 bg-alert/10 px-2 py-1 text-[12px] text-alert">
                GPS went bad at <b>{fmtDateTime(track.first_degraded)}</b> {TZ_LABEL} (NIC &lt; {nicThreshold} or NACp &lt;{' '}
                {nacpThreshold}). Marked on the map.
              </p>
            ) : (
              <p className="mb-2 text-[12px] text-slate-500">GPS quality stayed normal over this period.</p>
            )}
            <div className="h-36">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chart} margin={{ top: 4, right: 6, bottom: 0, left: -26 }}>
                  <CartesianGrid stroke="#12203a" vertical={false} />
                  <XAxis
                    dataKey="ts"
                    type="number"
                    domain={['dataMin', 'dataMax']}
                    tickFormatter={(t: number) => fmtTime(t)}
                    tick={{ fill: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    stroke="#1b2d4d"
                    minTickGap={30}
                  />
                  <YAxis domain={[0, 11]} ticks={[0, 4, 8, 11]} tick={{ fill: '#64748b', fontSize: 10 }} stroke="#1b2d4d" />
                  <Tooltip
                    contentStyle={{ background: '#08101c', border: '1px solid #1b2d4d', fontSize: 11 }}
                    labelFormatter={(t) => fmtDateTime(Number(t))}
                  />
                  <ReferenceLine y={nacpThreshold} stroke="#f59e0b" strokeDasharray="3 3" />
                  <Line type="stepAfter" dataKey="nacp" name="NACp" stroke="#22d3ee" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                  <Line type="stepAfter" dataKey="nic" name="NIC" stroke="#a78bfa" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-1 flex gap-3 font-mono text-[10px] text-slate-500">
              <span><span className="text-sky">━</span> NACp</span>
              <span><span className="text-dark-ship">━</span> NIC</span>
              <span><span className="text-alert">┅</span> degraded threshold</span>
            </div>
          </section>
        ) : (
          <section>
            <h3 className="label mb-1">Speed over ground</h3>
            <div className="h-28">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chart} margin={{ top: 4, right: 6, bottom: 0, left: -26 }}>
                  <CartesianGrid stroke="#12203a" vertical={false} />
                  <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} tickFormatter={(t: number) => fmtTime(t)}
                    tick={{ fill: '#64748b', fontSize: 10 }} stroke="#1b2d4d" minTickGap={30} />
                  <YAxis tick={{ fill: '#64748b', fontSize: 10 }} stroke="#1b2d4d" />
                  <Tooltip contentStyle={{ background: '#08101c', border: '1px solid #1b2d4d', fontSize: 11 }}
                    labelFormatter={(t) => fmtDateTime(Number(t))} />
                  <Line type="monotone" dataKey="speed" name="SOG (kn)" stroke="#2dd4bf" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            {anomalies.length > 0 && (
              <ul className="mt-2 space-y-1 text-[12px]">
                {anomalies.slice(0, 8).map((p) => (
                  <li key={p.ts} className="rounded border border-danger/30 bg-danger/10 px-2 py-1 text-red-300">
                    {fmtDateTime(p.ts)} — {p.flag}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        <p className="text-[10.5px] text-slate-500">
          {track.points.length} positions shown · the dashed amber part of the track on the map is where GPS was degraded
          {isAir ? '' : ' or the position was anomalous'}.
        </p>
      </div>
    </article>
  )
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded border border-ink-700 bg-ink-900/50 px-2 py-1">
      <div className="text-[9px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className={warn ? 'text-alert' : 'text-slate-200'}>{value}</div>
    </div>
  )
}
