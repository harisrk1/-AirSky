import { useState } from 'react'
import { useFetch } from '../hooks/useFetch'
import type { Entity, Incident, IncidentDetail } from '../api/types'
import { TZ_LABEL, fmtDateTime, fmtDuration, fmtUtc } from '../lib/format'
import { statusAt } from '../lib/incidents'
import { INCIDENT_COLOR, INCIDENT_ICON, INCIDENT_LABEL } from '../lib/theme'
import MiniMap, { type MiniTrack } from './MiniMap'

/** Copies a link that opens AIRSKY on this incident (at its moment on the timeline). */
function CopyLink({ id }: { id: string }) {
  const [done, setDone] = useState(false)
  const copy = async () => {
    const url = new URL(window.location.href)
    url.searchParams.set('incident', id)
    url.hash = ''
    try {
      await navigator.clipboard.writeText(url.toString())
    } catch {
      window.prompt('Copy this link', url.toString())
    }
    setDone(true)
    window.setTimeout(() => setDone(false), 1500)
  }
  return (
    <button
      onClick={copy}
      title="Copy a link to this incident"
      className="ml-auto rounded border border-ink-600 px-1.5 py-0.5 font-mono text-[9px] text-slate-400 hover:text-sky"
    >
      {done ? 'COPIED' : 'LINK'}
    </button>
  )
}

interface NearShip {
  mmsi: number
  name: string
  distance_km: number
  bearing: number
  compass: string
  sog: number | null
}

interface Props {
  incident: Incident
  /** The moment the map is showing — status is shown "as of" this time (matters in replay). */
  cursor: number | null
  onClose: () => void
  onSelectEntity: (e: Entity) => void
  onSelectIncident: (id: string) => void
}

/** Incident card: summary, timeline, confidence + reasons, entities, mini track map. */
export default function IncidentCard({ incident, cursor, onClose, onSelectEntity, onSelectIncident }: Props) {
  const detail = useFetch<IncidentDetail>(`/api/incidents/${incident.id}`, { u: incident.updated }, { debounceMs: 0 })
  const inc = detail.data?.incident ?? incident
  const color = INCIDENT_COLOR[inc.type]
  const cross = inc.type === 'cross_domain'
  const asOf = statusAt(inc, cursor)
  const STATUS = {
    active: { text: 'ACTIVE', cls: 'bg-danger/15 text-danger', hint: 'Happening at the moment shown on the map' },
    ended: { text: 'ENDED', cls: 'bg-ink-700 text-slate-400', hint: 'Over by the moment shown on the map' },
    future: { text: 'LATER', cls: 'bg-sky/10 text-sky', hint: 'Starts after the moment shown on the map' },
  }[asOf]

  const tracks: MiniTrack[] =
    detail.data?.tracks.map((t) => ({
      id: `${t.kind}-${t.id}`,
      color: t.kind === 'aircraft' ? '#22d3ee' : '#2dd4bf',
      points: t.points,
    })) ?? []

  const aircraft = inc.entities.filter((e) => e.kind === 'aircraft')
  const ships = inc.entities.filter((e) => e.kind === 'ship')

  return (
    <article
      className={`panel pointer-events-auto flex max-h-full w-full flex-col overflow-hidden sm:w-[380px] ${cross ? 'ring-1 ring-cross/60' : ''}`}
    >
      <header className="border-b border-ink-700 px-4 pb-3 pt-3" style={{ boxShadow: `inset 0 3px 0 ${color}` }}>
        <div className="flex items-center gap-2">
          <span style={{ color }}>{INCIDENT_ICON[inc.type]}</span>
          <span className="font-mono text-[10px] font-bold uppercase tracking-widest" style={{ color }}>
            {INCIDENT_LABEL[inc.type]}
          </span>
          <span title={STATUS.hint} className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${STATUS.cls}`}>
            {STATUS.text}
          </span>
          {inc.synthetic && (
            <span className="rounded bg-cross/15 px-1.5 py-0.5 font-mono text-[9px] text-cross" title="Generated from simulated data">
              SIMULATED
            </span>
          )}
          <CopyLink id={inc.id} />
          <button onClick={onClose} className="text-slate-500 hover:text-slate-200" aria-label="Close">
            ✕
          </button>
        </div>
        <h2 className="mt-2 text-[15px] font-semibold leading-snug text-slate-100">{inc.title}</h2>
        {cross && (
          <div className="mt-2 inline-flex items-center gap-1.5 rounded border border-cross/60 bg-cross/15 px-2 py-1 font-mono text-[10px] font-bold tracking-wider text-cross">
            ◆ CONFIRMED BY AIR &amp; SEA
          </div>
        )}
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-sm">
        <p className="leading-relaxed text-slate-300">{inc.summary}</p>

        <section>
          <h3 className="label mb-1.5">Timeline</h3>
          <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
            <div>
              <div className="text-slate-500">Start</div>
              <div className="text-slate-200">{fmtDateTime(inc.start)}</div>
              <div className="text-[10px] text-slate-500">{fmtUtc(inc.start)}</div>
            </div>
            <div>
              <div className="text-slate-500">{inc.status === 'open' && asOf === 'active' ? 'Last seen' : 'End'}</div>
              <div className="text-slate-200">{fmtDateTime(inc.end)}</div>
              <div className="text-[10px] text-slate-500">{fmtUtc(inc.end)}</div>
            </div>
            <div>
              <div className="text-slate-500">Duration</div>
              <div className="text-slate-200">{fmtDuration(inc.end - inc.start)}</div>
              <div className="text-[10px] text-slate-500">times in {TZ_LABEL}</div>
            </div>
          </div>
        </section>

        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <h3 className="label">Confidence</h3>
            <span className="font-mono text-xs" style={{ color }}>
              {Math.round(inc.confidence * 100)}%
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-ink-700">
            <div className="h-full rounded" style={{ width: `${inc.confidence * 100}%`, background: color }} />
          </div>
          <ul className="mt-2 space-y-1 text-[12px] text-slate-400">
            {inc.reasons.map((r) => (
              <li key={r} className="flex gap-2">
                <span style={{ color }}>›</span>
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h3 className="label mb-1.5">Where</h3>
          <MiniMap tracks={tracks} center={[inc.lon, inc.lat]} cells={inc.cells} cellColor={color} />
          <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
            <span>
              {inc.lat.toFixed(3)}°N {inc.lon.toFixed(3)}°E
            </span>
            <span>
              <span className="text-sky">━</span> aircraft <span className="text-sea">━</span> ship{' '}
              <span className="text-alert">┅</span> degraded / anomaly
            </span>
          </div>
        </section>

        {inc.type === 'emergency' && Array.isArray(inc.details.nearest_ships) && (
          <section>
            <h3 className="label mb-1.5">Nearest ships (search &amp; rescue)</h3>
            {(inc.details.nearest_ships as NearShip[]).length === 0 ? (
              <p className="text-[12px] text-slate-500">No ships received nearby — possible AIS coverage gap.</p>
            ) : (
              <table className="w-full font-mono text-[11px]">
                <thead className="text-left text-slate-500">
                  <tr>
                    <th className="font-normal">Vessel</th>
                    <th className="text-right font-normal">Distance</th>
                    <th className="text-right font-normal">Bearing</th>
                    <th className="text-right font-normal">Speed</th>
                  </tr>
                </thead>
                <tbody>
                  {(inc.details.nearest_ships as NearShip[]).map((sh) => (
                    <tr key={sh.mmsi} className="cursor-pointer hover:bg-ink-700" onClick={() => onSelectEntity({ kind: 'ship', id: sh.mmsi, label: sh.name })}>
                      <td className="py-0.5 text-sea">{sh.name}</td>
                      <td className="text-right text-slate-200">{sh.distance_km.toFixed(0)} km</td>
                      <td className="text-right text-slate-300">
                        {sh.bearing}° {sh.compass}
                      </td>
                      <td className="text-right text-slate-400">{sh.sog ?? '—'} kn</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}

        {(aircraft.length > 0 || ships.length > 0) && (
          <section>
            <h3 className="label mb-1.5">
              Involved · {aircraft.length} aircraft · {ships.length} ships
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {[...aircraft.slice(0, 24), ...ships.slice(0, 24)].map((e) => (
                <button
                  key={`${e.kind}-${e.id}`}
                  onClick={() => onSelectEntity(e)}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${
                    e.kind === 'aircraft'
                      ? 'border-sky/30 text-sky hover:bg-sky/10'
                      : 'border-sea/30 text-sea hover:bg-sea/10'
                  }`}
                  title={e.kind === 'aircraft' ? `ICAO ${e.id}` : `MMSI ${e.id}`}
                >
                  {e.kind === 'aircraft' ? '✈' : '⚓'} {String(e.label ?? e.id)}
                </button>
              ))}
            </div>
          </section>
        )}

        {detail.data && detail.data.related.length > 0 && (
          <section>
            <h3 className="label mb-1.5">Linked incidents</h3>
            <ul className="space-y-1">
              {detail.data.related.map((r) => (
                <li key={r.id}>
                  <button
                    onClick={() => onSelectIncident(r.id)}
                    className="w-full rounded border border-ink-700 px-2 py-1 text-left text-[12px] hover:bg-ink-800"
                    style={{ borderLeft: `3px solid ${INCIDENT_COLOR[r.type]}` }}
                  >
                    <span className="font-mono text-[9px] uppercase" style={{ color: INCIDENT_COLOR[r.type] }}>
                      {INCIDENT_LABEL[r.type]}
                    </span>{' '}
                    <span className="text-slate-300">{r.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="border-t border-ink-700 pt-2 text-[10.5px] leading-snug text-slate-500">
          Automated detection from public{' '}
          {inc.domain === 'sea' ? 'AIS' : inc.domain === 'air' ? 'ADS-B' : 'ADS-B and AIS'} broadcasts. Signals can
          be missing or wrong; treat this as a lead to verify, not a confirmed fact.
        </p>
      </div>
    </article>
  )
}
