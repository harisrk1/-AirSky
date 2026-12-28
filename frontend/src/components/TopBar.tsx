import type { ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { DEMO, type Dataset, demoDataset, switchDataset } from '../api/demo'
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
        <span className="label hidden xl:inline">sky · sea · awareness</span>
      </NavLink>

      {mode && (
        <span title={mode.hint} className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold tracking-widest ${mode.cls}`}>
          {status?.mode === 'live' && <span className="pulse-dot mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-danger align-middle text-danger" />}
          {mode.label}
        </span>
      )}

      {DEMO && <DemoSwitch />}

      <div className={`hidden items-center gap-2 ${DEMO ? 'min-[1760px]:flex' : 'md:flex'}`}>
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
          <a
            href={DEMO ? `${import.meta.env.BASE_URL}3d/` : 'https://harisrk1.github.io/-AirSky/3d/'}
            title="The night GPS failed over the Gulf, told in 3D"
            className="rounded px-2 py-1 uppercase tracking-wider text-slate-400 hover:text-slate-200"
          >
            3D story
          </a>
          <a
            href={DEMO ? `${import.meta.env.BASE_URL}play/` : 'https://harisrk1.github.io/-AirSky/play/'}
            title="Spot the spoof: a daily game from the newest real day"
            className="hidden rounded px-2 py-1 uppercase tracking-wider text-slate-400 hover:text-slate-200 xl:block"
          >
            Play
          </a>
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

/** Static demo only: pick the real day or the simulated air+sea scenario. */
function DemoSwitch() {
  const ds = demoDataset()
  const opt = (key: Dataset, label: ReactNode, hint: string) => (
    <button
      onClick={() => ds !== key && switchDataset(key)}
      title={hint}
      className={`px-2 py-0.5 ${ds === key ? (key !== 'sim' ? 'bg-sky/15 text-sky' : 'bg-cross/15 text-cross') : 'text-slate-500 hover:text-slate-200'}`}
    >
      {label}
    </button>
  )
  return (
    <div className="flex items-center gap-2">
      <div className="flex overflow-hidden rounded border border-ink-600 font-mono text-[10px] font-bold tracking-wider">
        {opt('real', <><span className="hidden 2xl:inline">REAL · </span>17 JUN<span className="hidden 2xl:inline"> 2025</span></>, 'Real adsb.lol aircraft data over the Gulf and Arabian Sea, 17 June 2025')}
        {opt('latest', <><span className="hidden 2xl:inline">REAL · </span>LATEST<span className="hidden 2xl:inline"> DAY</span></>, 'The newest day of real adsb.lol data, refreshed every morning')}
        {opt('sim', <>SIM<span className="hidden 2xl:inline"> · AIR + SEA</span></>, 'Synthetic aircraft and ships with every kind of incident, incl. air+sea confirmation')}
      </div>
      <a
        href="https://github.com/harisrk1/-AirSky"
        target="_blank"
        rel="noreferrer"
        title="Static demo: pre-computed by AIRSKY's own API. Run it yourself for live data."
        className="hidden rounded border border-alert/40 bg-alert/10 px-1.5 py-0.5 font-mono text-[9px] tracking-widest text-alert xl:inline"
      >
        STATIC DEMO ↗
      </a>
    </div>
  )
}
