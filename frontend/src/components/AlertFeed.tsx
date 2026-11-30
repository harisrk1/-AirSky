import { useMemo, useState } from 'react'
import type { Incident, IncidentType } from '../api/types'
import { fmtDateTime, fmtDuration, fmtTime } from '../lib/format'
import { INCIDENT_COLOR, INCIDENT_ICON, INCIDENT_LABEL } from '../lib/theme'

type Filter = 'all' | 'air' | 'sea' | 'cross'

interface Props {
  incidents: Incident[]
  cursor: number | null
  selectedId: string | null
  onSelect: (i: Incident) => void
  collapsed: boolean
  onCollapse: () => void
}

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'cross', label: 'Air+Sea' },
  { key: 'air', label: 'Air' },
  { key: 'sea', label: 'Sea' },
]

/** Live alert feed: newest incidents first, colour-coded by type, click to fly to it. */
export default function AlertFeed({ incidents, cursor, selectedId, onSelect, collapsed, onCollapse }: Props) {
  const [filter, setFilter] = useState<Filter>('all')

  // Incidents that are part of an "air & sea" confirmation are folded under it.
  const linked = useMemo(() => {
    const m = new Map<string, number>()
    for (const i of incidents) if (i.type === 'cross_domain') for (const r of i.related) m.set(r, (m.get(r) ?? 0) + 1)
    return m
  }, [incidents])

  const visible = useMemo(() => {
    const at = cursor ?? Infinity
    return incidents
      .filter((i) => i.start <= at)
      .filter((i) => filter !== 'all' || !linked.has(i.id))
      .filter((i) =>
        filter === 'all' ? true : filter === 'cross' ? i.type === 'cross_domain' : i.domain === filter || i.domain === 'both',
      )
      .sort((a, b) => b.start - a.start)
  }, [incidents, cursor, filter, linked])

  const activeCount = visible.filter((i) => cursor !== null && i.start <= cursor && i.end >= cursor - 10 * 60_000).length

  return (
    <section className="panel pointer-events-auto flex max-h-full w-full flex-col sm:w-80">
      <button onClick={onCollapse} className="flex items-center justify-between px-3 pb-2 pt-3">
        <span className="label">Alert feed</span>
        <span className="flex items-center gap-2 font-mono text-[10px]">
          <span className="text-alert">{activeCount} active</span>
          <span className="text-slate-500">{visible.length} total</span>
          <span className="text-slate-500">{collapsed ? '+' : '–'}</span>
        </span>
      </button>
      {!collapsed && (
        <>
          <div className="flex gap-1 px-3 pb-2">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`rounded px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
                  filter === f.key ? 'bg-ink-600 text-slate-100' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2 pb-2">
            {visible.length === 0 && (
              <li className="px-2 py-6 text-center text-xs text-slate-500">
                No incidents{cursor ? ' up to this moment' : ''}. Hatched map areas are unobserved, not clear.
              </li>
            )}
            {visible.slice(0, 250).map((i) => (
              <AlertItem
                key={i.id}
                i={i}
                active={cursor !== null && i.start <= cursor && i.end >= cursor - 10 * 60_000}
                selected={i.id === selectedId}
                onClick={() => onSelect(i)}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function AlertItem({ i, active, selected, onClick }: { i: Incident; active: boolean; selected: boolean; onClick: () => void }) {
  const color = INCIDENT_COLOR[i.type as IncidentType]
  const cross = i.type === 'cross_domain'
  return (
    <li>
      <button
        onClick={onClick}
        className={`group w-full rounded-md border px-2.5 py-2 text-left transition ${
          selected ? 'border-slate-400 bg-ink-700' : 'border-ink-700 bg-ink-900/50 hover:border-ink-500 hover:bg-ink-800'
        } ${cross ? 'bg-gradient-to-r from-cross/15 to-transparent' : ''}`}
        style={{ borderLeft: `3px solid ${color}` }}
      >
        <div className="flex items-center gap-1.5">
          <span className="text-xs" style={{ color }}>
            {INCIDENT_ICON[i.type]}
          </span>
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider" style={{ color }}>
            {INCIDENT_LABEL[i.type]}
          </span>
          {i.synthetic && <span className="rounded bg-cross/15 px-1 font-mono text-[9px] text-cross">SIM</span>}
          <span className="ml-auto font-mono text-[10px] text-slate-500">{fmtTime(i.start)}</span>
        </div>
        <div className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-slate-200">{i.title}</div>
        <div className="mt-1.5 flex items-center gap-2">
          {active ? (
            <span className="flex items-center gap-1 font-mono text-[9px] font-bold text-danger">
              <span className="pulse-dot inline-block h-1.5 w-1.5 rounded-full bg-danger text-danger" /> ACTIVE
            </span>
          ) : (
            <span className="font-mono text-[9px] text-slate-500" title={fmtDateTime(i.end)}>
              {fmtDuration(i.end - i.start)}
            </span>
          )}
          <div className="h-1 flex-1 overflow-hidden rounded bg-ink-700" title={`Confidence ${Math.round(i.confidence * 100)}%`}>
            <div className="h-full rounded" style={{ width: `${i.confidence * 100}%`, background: color }} />
          </div>
          <span className="font-mono text-[9px] text-slate-400">{Math.round(i.confidence * 100)}%</span>
        </div>
        {cross && (
          <div className="mt-1.5 flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded border border-cross/50 bg-cross/10 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-cross">
              ◆ CONFIRMED BY AIR &amp; SEA
            </span>
            <span className="font-mono text-[9px] text-slate-500">+{i.related.length} linked</span>
          </div>
        )}
      </button>
    </li>
  )
}
