import { toPng } from 'html-to-image'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Incident, IncidentType } from '../api/types'
import { useFetch } from '../hooks/useFetch'
import { useStatus } from '../hooks/useStatus'
import { TZ_LABEL, fmtDateTime, fmtDuration } from '../lib/format'
import { loadLand } from '../lib/land'
import { INCIDENT_COLOR, INCIDENT_LABEL } from '../lib/theme'

interface Activity {
  id: string
  name: string
  total: number
}

interface Brief {
  generated_at: number
  start: number
  end: number
  period_label: string
  days_with_data: number
  mode: string
  synthetic: boolean
  counts: Partial<Record<IncidentType, number>>
  total_incidents: number
  observed: { aircraft: number; air_reports: number; ships: number; ship_reports: number }
  findings: string[]
  hotspots: { h3: string; name: string; degraded_aircraft: number; windows: number; peak_ratio: number; cells: number }[]
  daily: ({ day: string; degraded_sightings: number } & Partial<Record<IncidentType, number>>)[]
  notable: Incident[]
  ports: Activity[]
  airports: Activity[]
  region: { lat_min: number; lat_max: number; lon_min: number; lon_max: number }
  hotspot_points: { lat: number; lon: number; weight: number; name: string }[]
  incident_points: { lat: number; lon: number; type: IncidentType }[]
  methodology: string[]
  sources: string[]
}

const TYPES: IncidentType[] = ['cross_domain', 'jamming', 'spoof_air', 'spoof_sea', 'dark_ship', 'rendezvous', 'emergency']

/** Weekly brief: an auto-generated, intelligence-style report of the last 7 days, exportable as PDF / PNG. */
export default function BriefPage() {
  const { status } = useStatus(15000)
  const end = status ? (status.mode === 'replay' ? status.data_end ?? status.now : status.now) : undefined
  const endRounded = end ? Math.ceil(end / 600_000) * 600_000 : undefined
  const brief = useFetch<Brief>('/api/brief', { end: endRounded }, { enabled: Boolean(endRounded), debounceMs: 0 })
  const sheet = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)

  const exportPng = async () => {
    if (!sheet.current) return
    setBusy(true)
    try {
      const url = await toPng(sheet.current, { pixelRatio: 2, backgroundColor: '#05080f', cacheBust: true })
      const a = document.createElement('a')
      a.href = url
      a.download = `airsky-brief-${new Date(brief.data?.end ?? Date.now()).toISOString().slice(0, 10)}.png`
      a.click()
    } finally {
      setBusy(false)
    }
  }

  const b = brief.data
  return (
    <div className="h-full overflow-y-auto bg-ink-950">
      <div className="no-print sticky top-0 z-10 border-b border-ink-700 bg-ink-900/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-2.5">
          <Link to="/" className="font-mono text-sm font-bold tracking-[0.3em] text-sky">
            AIRSKY
          </Link>
          <span className="label">weekly brief</span>
          <div className="ml-auto flex gap-2">
            <Link to="/" className="rounded border border-ink-600 px-3 py-1 text-xs text-slate-300 hover:bg-ink-700">
              ← Map
            </Link>
            <button
              onClick={() => window.print()}
              disabled={!b}
              className="rounded border border-sky/40 bg-sky/10 px-3 py-1 text-xs text-sky hover:bg-sky/20 disabled:opacity-40"
            >
              Export PDF
            </button>
            <button
              onClick={exportPng}
              disabled={!b || busy}
              className="rounded border border-sea/40 bg-sea/10 px-3 py-1 text-xs text-sea hover:bg-sea/20 disabled:opacity-40"
            >
              {busy ? 'Rendering…' : 'Export image'}
            </button>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl p-3 sm:p-6">
        {!b && (
          <div className="panel p-10 text-center text-sm text-slate-400">
            {brief.error ? `Could not load the brief: ${brief.error}` : 'Compiling the weekly brief…'}
          </div>
        )}
        {b && (
          <div ref={sheet} className="brief print-page relative overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-5 sm:p-10">
            {b.synthetic && (
              <div className="pointer-events-none absolute -right-16 top-10 rotate-12 select-none border-2 border-cross/40 px-16 py-1 font-mono text-sm font-bold tracking-[0.4em] text-cross/50">
                SIMULATED DATA
              </div>
            )}
            <header className="border-b border-ink-600 pb-5">
              <div className="font-mono text-[10px] tracking-[0.35em] text-slate-500">
                UNCLASSIFIED // PUBLIC OPEN DATA // FOR AWARENESS ONLY
              </div>
              <h1 className="mt-3 font-mono text-2xl font-bold tracking-[0.2em] text-slate-100 sm:text-3xl">
                AIRSKY WEEKLY BRIEF
              </h1>
              <p className="mt-1 text-sm text-slate-400">
                Sky &amp; sea domain awareness · Pakistan, the Arabian Sea and the Gulf routes
              </p>
              <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 font-mono text-[11px] text-slate-400">
                <span>
                  PERIOD <b className="text-slate-200">{b.period_label}</b>
                </span>
                <span>
                  DATA <b className="text-slate-200">{b.days_with_data >= 6.9 ? '7 days' : `${b.days_with_data} of 7 days`}</b>
                </span>
                <span>
                  MODE <b className="text-slate-200">{b.mode.toUpperCase()}</b>
                </span>
                <span>
                  GENERATED <b className="text-slate-200">{fmtDateTime(b.generated_at)} {TZ_LABEL}</b>
                </span>
              </div>
            </header>

            {/* Key figures */}
            <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <Figure label="Incidents" value={b.total_incidents} color="#cbd5e1" />
              <Figure label="Air + sea confirmed" value={b.counts.cross_domain ?? 0} color={INCIDENT_COLOR.cross_domain} />
              <Figure label="GPS interference" value={b.counts.jamming ?? 0} color={INCIDENT_COLOR.jamming} />
              <Figure label="Dark ships" value={b.counts.dark_ship ?? 0} color={INCIDENT_COLOR.dark_ship} />
              <Figure label="Aircraft observed" value={b.observed.aircraft} color="#22d3ee" />
              <Figure label="Ships observed" value={b.observed.ships} color="#2dd4bf" />
            </section>

            {/* Key findings */}
            <section className="mt-8">
              <SectionTitle n={1} title="Key findings" />
              <ol className="mt-3 space-y-2.5">
                {b.findings.map((f, i) => (
                  <li key={i} className="flex gap-3 text-[14px] leading-relaxed text-slate-300">
                    <span className="mt-0.5 font-mono text-xs text-sky">{String(i + 1).padStart(2, '0')}</span>
                    <span>{f}</span>
                  </li>
                ))}
              </ol>
            </section>

            {/* Map + daily chart */}
            <section className="mt-8 grid gap-6 lg:grid-cols-2">
              <div>
                <SectionTitle n={2} title="Where" />
                <BriefMap b={b} />
                <p className="mt-1 font-mono text-[10px] text-slate-500">
                  Amber = GPS-interference hotspots (size = degraded aircraft) · dots = notable incidents
                </p>
              </div>
              <div>
                <SectionTitle n={3} title="When" />
                <div className="mt-3 h-64 rounded-lg border border-ink-700 p-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={b.daily} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
                      <CartesianGrid stroke="#12203a" vertical={false} />
                      <XAxis dataKey="day" tickFormatter={(d: string) => d.slice(5)} tick={{ fill: '#94a3b8', fontSize: 10 }} stroke="#1b2d4d" />
                      <YAxis allowDecimals={false} tick={{ fill: '#94a3b8', fontSize: 10 }} stroke="#1b2d4d" />
                      <Tooltip contentStyle={{ background: '#08101c', border: '1px solid #1b2d4d', fontSize: 11 }} />
                      <Legend wrapperStyle={{ fontSize: 10 }} formatter={(v: string) => INCIDENT_LABEL[v as IncidentType] ?? v} />
                      {TYPES.filter((t) => b.counts[t]).map((t) => (
                        <Bar key={t} dataKey={t} stackId="a" fill={INCIDENT_COLOR[t]} isAnimationActive={false} />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <p className="mt-1 font-mono text-[10px] text-slate-500">Incidents per day ({TZ_LABEL}) by type</p>
              </div>
            </section>

            {/* Hotspots */}
            <section className="mt-8">
              <SectionTitle n={4} title="Most-jammed areas" />
              {b.hotspots.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">No area reached medium or high interference.</p>
              ) : (
                <table className="mt-3 w-full text-left text-[13px]">
                  <thead className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                    <tr className="border-b border-ink-700">
                      <th className="py-1.5 font-normal">#</th>
                      <th className="font-normal">Area</th>
                      <th className="text-right font-normal">Degraded sightings</th>
                      <th className="text-right font-normal">Peak share</th>
                      <th className="hidden text-right font-normal sm:table-cell">Map cells</th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.hotspots.map((h, i) => (
                      <tr key={h.h3} className="border-b border-ink-800">
                        <td className="py-1.5 font-mono text-slate-500">{i + 1}</td>
                        <td className="text-slate-200">{h.name}</td>
                        <td className="text-right font-mono text-alert">{h.degraded_aircraft.toLocaleString()}</td>
                        <td className="text-right font-mono text-slate-300">{Math.round(h.peak_ratio * 100)}%</td>
                        <td className="hidden text-right font-mono text-slate-400 sm:table-cell">{h.cells}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            {/* Notable incidents */}
            <section className="mt-8">
              <SectionTitle n={5} title="Notable incidents" />
              <div className="mt-3 space-y-3">
                {b.notable.length === 0 && <p className="text-sm text-slate-500">None.</p>}
                {b.notable.map((i) => (
                  <article
                    key={i.id}
                    className="rounded-lg border border-ink-700 bg-ink-850/60 px-4 py-3"
                    style={{ borderLeft: `3px solid ${INCIDENT_COLOR[i.type]}` }}
                  >
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                      <span className="font-bold uppercase tracking-wider" style={{ color: INCIDENT_COLOR[i.type] }}>
                        {INCIDENT_LABEL[i.type]}
                      </span>
                      <span className="text-slate-500">
                        {fmtDateTime(i.start)} {TZ_LABEL} · {fmtDuration(i.end - i.start)}
                      </span>
                      <span className="ml-auto text-slate-400">confidence {Math.round(i.confidence * 100)}%</span>
                    </div>
                    <h3 className="mt-1 text-[14px] font-semibold text-slate-100">
                      <Link to={`/?incident=${encodeURIComponent(i.id)}`} className="hover:text-sky hover:underline" title="Open on the map">
                        {i.title}
                      </Link>
                    </h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-slate-400">{i.summary}</p>
                  </article>
                ))}
              </div>
            </section>

            {/* Activity */}
            <section className="mt-8 grid gap-6 sm:grid-cols-2">
              <ActivityTable title="Port activity (distinct ships heard)" items={b.ports} n={6} />
              <ActivityTable title="Airport activity (aircraft below 10,000 ft)" items={b.airports} n={7} />
            </section>

            {/* Method */}
            <section className="mt-8 border-t border-ink-700 pt-5">
              <SectionTitle n={8} title="Method, sources and limits" />
              <ul className="mt-3 space-y-1.5 text-[12px] leading-relaxed text-slate-400">
                {b.methodology.map((m) => (
                  <li key={m}>· {m}</li>
                ))}
                {b.sources.map((m) => (
                  <li key={m}>· {m}</li>
                ))}
                <li>
                  · Absence of alerts is not evidence of absence: areas without receivers are unobserved. ADS-B and AIS
                  are self-reported broadcasts and can be wrong, switched off or deliberately faked.
                </li>
                <li>· Map data © OpenStreetMap contributors, Natural Earth; aircraft data © adsb.lol contributors (ODbL).</li>
              </ul>
              <p className="mt-4 font-mono text-[10px] tracking-widest text-slate-600">
                AIRSKY · AUTO-GENERATED FROM PUBLIC DATA · TEMPLATES ONLY, NO HUMAN OR AI EDITING
              </p>
            </section>
          </div>
        )}
      </div>
    </div>
  )
}

function SectionTitle({ n, title }: { n: number; title: string }) {
  return (
    <h2 className="flex items-baseline gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.25em] text-slate-400">
      <span className="text-sky">{String(n).padStart(2, '0')}</span> {title}
    </h2>
  )
}

function Figure({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-850/60 px-3 py-2.5">
      <div className="font-mono text-2xl font-bold" style={{ color }}>
        {value.toLocaleString()}
      </div>
      <div className="mt-0.5 text-[10.5px] uppercase tracking-wider text-slate-500">{label}</div>
    </div>
  )
}

function ActivityTable({ title, items, n }: { title: string; items: Activity[]; n: number }) {
  return (
    <div>
      <SectionTitle n={n} title={title} />
      <table className="mt-3 w-full text-[13px]">
        <tbody>
          {items.map((a) => (
            <tr key={a.id} className="border-b border-ink-800">
              <td className="py-1 text-slate-300">{a.name}</td>
              <td className="text-right font-mono text-slate-200">{a.total ? a.total.toLocaleString() : <span className="text-slate-600">no data</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function BriefMap({ b }: { b: Brief }) {
  const [land, setLand] = useState<[number, number][][]>([])
  useEffect(() => {
    loadLand().then(setLand).catch(() => setLand([]))
  }, [])
  const { lat_min, lat_max, lon_min, lon_max } = b.region
  const W = 460
  const k = Math.cos((((lat_min + lat_max) / 2) * Math.PI) / 180)
  const H = Math.round((W * (lat_max - lat_min)) / ((lon_max - lon_min) * k))
  const px = (lon: number, lat: number): [number, number] => [
    ((lon - lon_min) / (lon_max - lon_min)) * W,
    ((lat_max - lat) / (lat_max - lat_min)) * H,
  ]
  const paths = useMemo(
    () =>
      land.map((ring) => ring.map(([lo, la], i) => `${i ? 'L' : 'M'}${px(lo, la).map((v) => v.toFixed(1)).join(',')}`).join('') + 'Z'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [land, lat_min, lat_max, lon_min, lon_max],
  )
  const maxW = Math.max(1, ...b.hotspot_points.map((h) => h.weight))
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 w-full rounded-lg border border-ink-700 bg-[#050a13]">
      {paths.map((d, i) => (
        <path key={i} d={d} fill="#14233d" stroke="#3b5683" strokeWidth={0.6} />
      ))}
      {b.hotspot_points.map((h) => {
        const [x, y] = px(h.lon, h.lat)
        return (
          <circle key={`${h.lat},${h.lon}`} cx={x} cy={y} r={3 + 14 * Math.sqrt(h.weight / maxW)} fill="#f59e0b" fillOpacity={0.35} stroke="#f59e0b" strokeWidth={0.8} />
        )
      })}
      {b.incident_points.map((p, i) => {
        const [x, y] = px(p.lon, p.lat)
        return <circle key={i} cx={x} cy={y} r={3.2} fill={INCIDENT_COLOR[p.type]} stroke="#05080f" strokeWidth={1} />
      })}
    </svg>
  )
}
