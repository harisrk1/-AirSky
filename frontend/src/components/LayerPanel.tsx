import type { JamLevel } from '../api/types'
import { JAM_LABEL } from '../lib/theme'

export type LayerKey = 'sky' | 'sea' | 'jamming' | 'incidents' | 'coverage'

export interface LayerState {
  sky: boolean
  sea: boolean
  jamming: boolean
  incidents: boolean
  coverage: boolean
}

const LAYERS: { key: LayerKey; label: string; color: string; hint: string }[] = [
  { key: 'sky', label: 'Sky', color: '#22d3ee', hint: 'Aircraft from ADS-B' },
  { key: 'sea', label: 'Sea', color: '#2dd4bf', hint: 'Ships from AIS' },
  { key: 'jamming', label: 'Jamming', color: '#f59e0b', hint: 'Share of aircraft reporting degraded GPS, per hexagon' },
  { key: 'incidents', label: 'Incidents', color: '#e879f9', hint: 'Detected events' },
  { key: 'coverage', label: 'Coverage', color: '#64748b', hint: 'Where AIS ships are received; hatched = no data' },
]

const LEGEND: JamLevel[] = ['high', 'medium', 'low', 'none', 'no_data']
const SWATCH: Record<JamLevel, string> = {
  high: 'bg-danger/80 border-red-400',
  medium: 'bg-alert/70 border-alert',
  low: 'bg-yellow-400/40 border-yellow-400/70',
  none: 'bg-sky/10 border-sky/30',
  no_data: 'hatch border-slate-500/60',
}

interface Props {
  layers: LayerState
  onToggle: (k: LayerKey) => void
  counts: Partial<Record<LayerKey, number | string>>
  jamWindow: '15m' | '24h'
  onJamWindow: (w: '15m' | '24h') => void
  jamCounts?: Record<JamLevel, number>
  collapsed: boolean
  onCollapse: () => void
}

export default function LayerPanel({ layers, onToggle, counts, jamWindow, onJamWindow, jamCounts, collapsed, onCollapse }: Props) {
  return (
    <section className="panel pointer-events-auto w-56 p-3">
      <button onClick={onCollapse} className="flex w-full items-center justify-between">
        <span className="label">Layers</span>
        <span className="font-mono text-xs text-slate-500">{collapsed ? '+' : '–'}</span>
      </button>
      {!collapsed && (
        <>
          <ul className="mt-2 space-y-1">
            {LAYERS.map((l) => (
              <li key={l.key}>
                <button
                  title={l.hint}
                  onClick={() => onToggle(l.key)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm transition ${
                    layers[l.key] ? 'bg-ink-700/70 text-slate-100' : 'text-slate-500 hover:bg-ink-800'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-sm border"
                    style={{ background: layers[l.key] ? l.color : 'transparent', borderColor: l.color }}
                  />
                  <span className="flex-1">{l.label}</span>
                  <span className="font-mono text-[10px] text-slate-500">{counts[l.key] ?? ''}</span>
                </button>
              </li>
            ))}
          </ul>

          {layers.jamming && (
            <div className="mt-3 border-t border-ink-700 pt-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="label">GPS quality</span>
                <div className="flex overflow-hidden rounded border border-ink-600 font-mono text-[10px]">
                  {(['15m', '24h'] as const).map((w) => (
                    <button
                      key={w}
                      onClick={() => onJamWindow(w)}
                      className={`px-1.5 py-0.5 ${jamWindow === w ? 'bg-ink-600 text-sky' : 'text-slate-500'}`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
              <ul className="space-y-1 text-[11px] text-slate-400">
                {LEGEND.map((lvl) => (
                  <li key={lvl} className="flex items-center gap-2">
                    <span className={`h-3 w-4 rounded-sm border ${SWATCH[lvl]}`} />
                    <span className="flex-1">{JAM_LABEL[lvl]}</span>
                    <span className="font-mono text-[10px] text-slate-500">{jamCounts?.[lvl] ?? ''}</span>
                  </li>
                ))}
                <li className="flex items-center gap-2">
                  <span className="hatch-faint h-3 w-4 rounded-sm border border-slate-700" />
                  <span className="flex-1">Not observed</span>
                </li>
              </ul>
              <p className="mt-2 text-[10px] leading-snug text-slate-500">
                Hatched areas had no or too few aircraft — <em>unknown</em>, not “clear”.
              </p>
            </div>
          )}
        </>
      )}
    </section>
  )
}
