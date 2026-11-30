import { useMemo } from 'react'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Incident, IncidentType } from '../api/types'
import { useFetch } from '../hooks/useFetch'
import { fmtTime } from '../lib/format'
import { INCIDENT_COLOR, INCIDENT_LABEL } from '../lib/theme'

interface Hotspot {
  h3: string
  name: string
  lat: number
  lon: number
  degraded_aircraft: number
  windows: number
  peak_ratio: number
}

interface Activity {
  id: string
  name: string
  kind: 'port' | 'airport'
  series: { t: number; count: number }[]
  total: number
}

export interface StatsResponse {
  start: number
  end: number
  incidents_by_type: Record<string, number>
  active: number
  hotspots: Hotspot[]
  ports: Activity[]
  airports: Activity[]
}

interface Props {
  open: boolean
  onToggle: () => void
  cursor: number | null
  range: [number, number] | null
  incidents: Incident[]
  onSelectIncident: (i: Incident) => void
}

const TYPES: IncidentType[] = ['cross_domain', 'jamming', 'spoof_air', 'spoof_sea', 'dark_ship', 'rendezvous', 'emergency']

/** Stats: active incidents, most-jammed areas this week, activity at key ports and airports. */
export default function StatsPanel({ open, onToggle, cursor, range, incidents, onSelectIncident }: Props) {
  const end = cursor ? Math.ceil(cursor / 300_000) * 300_000 : undefined
  const start = end && range ? Math.max(range[0], end - 7 * 86400_000) : undefined
  const stats = useFetch<StatsResponse>('/api/stats', { start, end }, { enabled: open && Boolean(end), debounceMs: 600 })

  const active = useMemo(
    () => (cursor === null ? [] : incidents.filter((i) => i.start <= cursor && i.end >= cursor - 10 * 60_000)),
    [incidents, cursor],
  )
  const counts = useMemo(() => {
    const c: Partial<Record<IncidentType, number>> = {}
    for (const i of incidents) if (cursor === null || i.start <= cursor) c[i.type] = (c[i.type] ?? 0) + 1
    return c
  }, [incidents, cursor])

  return (
    <section className="panel pointer-events-auto flex min-h-0 w-56 flex-col">
      <button onClick={onToggle} className="flex items-center justify-between px-3 py-2.5">
        <span className="label">Stats</span>
        <span className="font-mono text-[10px] text-slate-500">
          <span className="text-alert">{active.length} active</span> {open ? '–' : '+'}
        </span>
      </button>
      {open && (
        <div className="min-h-0 space-y-3 overflow-y-auto px-3 pb-3">
          <div>
            <div className="label mb-1">Incidents (period)</div>
            <ul className="space-y-0.5 text-[11px]">
              {TYPES.filter((t) => counts[t]).map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-sm" style={{ background: INCIDENT_COLOR[t] }} />
                  <span className="flex-1 text-slate-400">{INCIDENT_LABEL[t]}</span>
                  <span className="font-mono text-slate-200">{counts[t]}</span>
                </li>
              ))}
              {!Object.keys(counts).length && <li className="text-slate-500">None yet</li>}
            </ul>
          </div>

          {active.length > 0 && (
            <div>
              <div className="label mb-1">Active now</div>
              <ul className="space-y-1">
                {active.slice(0, 5).map((i) => (
                  <li key={i.id}>
                    <button
                      onClick={() => onSelectIncident(i)}
                      className="w-full truncate rounded px-1 text-left text-[11px] text-slate-300 hover:bg-ink-700"
                      style={{ borderLeft: `2px solid ${INCIDENT_COLOR[i.type]}` }}
                      title={i.title}
                    >
                      {i.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <div className="label mb-1">Most-jammed areas (7 days)</div>
            {stats.data?.hotspots.length ? (
              <ol className="space-y-1 text-[11px]">
                {stats.data.hotspots.slice(0, 5).map((h, n) => (
                  <li key={h.h3} className="flex items-baseline gap-1.5">
                    <span className="font-mono text-slate-500">{n + 1}.</span>
                    <span className="flex-1 leading-tight text-slate-300">{h.name}</span>
                    <span className="font-mono text-alert" title="degraded aircraft-sightings">
                      {h.degraded_aircraft}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-[11px] text-slate-500">{stats.loading ? 'Loading…' : 'No interference recorded.'}</p>
            )}
          </div>

          {stats.data && (
            <>
              <ActivityChart title="Port activity (ships heard)" items={stats.data.ports} color="#2dd4bf" />
              <ActivityChart title="Airport activity (aircraft < 10,000 ft)" items={stats.data.airports} color="#22d3ee" />
            </>
          )}
        </div>
      )}
    </section>
  )
}

function ActivityChart({ title, items, color }: { title: string; items: Activity[]; color: string }) {
  const data = items.filter((i) => i.total > 0).slice(0, 6).map((i) => ({ name: i.name, total: i.total }))
  return (
    <div>
      <div className="label mb-1">{title}</div>
      {data.length === 0 ? (
        <p className="text-[11px] text-slate-500">No data in this period.</p>
      ) : (
        <div style={{ height: 22 * data.length + 10 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 0, right: 8, bottom: 0, left: 0 }}>
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey="name"
                width={78}
                tick={{ fill: '#94a3b8', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: '#12203a' }}
                contentStyle={{ background: '#08101c', border: '1px solid #1b2d4d', fontSize: 11 }}
              />
              <Bar dataKey="total" fill={color} radius={[0, 3, 3, 0]} barSize={10} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      {items[0]?.series.length ? (
        <p className="mt-0.5 font-mono text-[9px] text-slate-600">
          {fmtTime(items[0].series[0].t)}–{fmtTime(items[0].series[items[0].series.length - 1].t)}
        </p>
      ) : null}
    </div>
  )
}
