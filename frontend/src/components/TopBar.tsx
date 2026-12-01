import { NavLink } from 'react-router-dom'
import type { Mode, SourceStatus, Status } from '../api/types'
import { TZ_LABEL, fmtDateYear, fmtTimeSec, fmtUtc } from '../lib/format'

const MODE_STYLE: Record<Mode, { label: string; cls: string; hint: string }> = {
  live: { label: 'LIVE', cls: 'text-danger border-danger/50 bg-danger/10', hint: 'Real-time public ADS-B / AIS feeds' },
  replay: {
    label: 'REPLAY',
    cls: 'text-sky border-sky/40 bg-sky/10',
    hint: 'A real historical day of adsb.lol data, played back',
  },
  mock: {
    label: 'MOCK · SIMULATED',
    cls: 'text-cross border-cross/40 bg-cross/10',
    hint: 'Fully synthetic aircraft and ships with scripted test events',
  },
}

const STATE_DOT: Record<SourceStatus['state'], string> = {
  online: 'bg-sea',
  starting: 'bg-slate-400',
  degraded: 'bg-alert',
  offline: 'bg-danger',
  disabled: 'bg-slate-600',
}

interface Props {
  status: Status | null
  offline: boolean
  cursor: number | null
  live: boolean
  onHelp?: () => void
}

export default function TopBar({ status, offline, cursor, live, onHelp }: Props) {
  const mode = status ? MODE_STYLE[status.mode] : null
  return (
    <header className="panel scanlines pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 sm:px-4">
      <NavLink to="/" className="flex items-baseline gap-2">
        <span className="font-mono text-base font-bold tracking-[0.35em] text-sky sm:text-lg">AIRSKY</span>
        <span className="label hidden lg:inline">sky · sea · awareness</span>
      </NavLink>

      {mode && (
        <span title={mode.hint} className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold tracking-widest ${mode.cls}`}>
          {status?.mode === 'live' && <span className="pulse-dot mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-danger align-middle text-danger" />}
          {mode.label}
        </span>
      )}

      <div className="hidden items-center gap-2 md:flex">
        {offline && <SourcePill name="AIRSKY API" state="offline" detail="Backend not reachable — is it running?" />}
        {status?.sources.map((s) => (
          <SourcePill key={s.id} name={s.name} state={s.state} detail={s.detail} synthetic={s.synthetic} domain={s.domain} />
        ))}
        {status && status.progress.stage !== 'ready' && (
          <span className="font-mono text-[10px] text-alert">
            {status.progress.stage}
            {status.progress.fraction > 0 && ` ${Math.round(status.progress.fraction * 100)}%`}
          </span>
        )}
      </div>

      <div className="ml-auto flex items-center gap-4">
        {cursor && (
          <div className="text-right font-mono leading-tight" title="Pakistan Standard Time (UTC+5)">
            <div className="text-sm text-slate-100 sm:text-base">
              {fmtTimeSec(cursor)} <span className="text-[10px] text-slate-500">{TZ_LABEL}</span>
            </div>
            <div className="hidden text-[10px] text-slate-500 sm:block">
              {fmtDateYear(cursor)} · {fmtUtc(cursor)}
              {!live && status?.mode !== 'replay' && <span className="ml-1 text-alert">· HISTORY</span>}
            </div>
          </div>
        )}
        <nav className="flex gap-1 font-mono text-[11px]">
          {[
            ['/', 'Map'],
            ['/brief', 'Brief'],
            ['/about', 'About'],
          ].map(([to, label]) => (
            <NavLink
              key={to}
              to={to}
              end
              className={({ isActive }) =>
                `rounded px-2 py-1 uppercase tracking-wider ${isActive ? 'bg-ink-700 text-sky' : 'text-slate-400 hover:text-slate-200'}`
              }
            >
              {label}
            </NavLink>
          ))}
          {onHelp && (
            <button
              onClick={onHelp}
              title="Keyboard shortcuts (?)"
              className="hidden rounded px-2 py-1 text-slate-500 hover:text-sky sm:block"
              aria-label="Keyboard shortcuts"
            >
              ?
            </button>
          )}
        </nav>
      </div>
    </header>
  )
}

function SourcePill({
  name,
  state,
  detail,
  synthetic,
  domain,
}: {
  name: string
  state: SourceStatus['state']
  detail: string
  synthetic?: boolean
  domain?: string
}) {
  return (
    <span
      title={`${name}: ${state}${detail ? ` — ${detail}` : ''}`}
      className="flex items-center gap-1.5 rounded border border-ink-700 bg-ink-900/60 px-2 py-0.5 font-mono text-[10px] text-slate-400"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${STATE_DOT[state]}`} />
      <span className={domain === 'sea' ? 'text-sea' : domain === 'air' ? 'text-sky' : ''}>{name}</span>
      {synthetic && <span className="text-cross">SIM</span>}
      {state !== 'online' && <span className="uppercase">{state}</span>}
    </span>
  )
}
