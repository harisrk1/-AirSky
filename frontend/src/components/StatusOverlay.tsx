import type { Status } from '../api/types'

/** Full-screen states: backend unreachable, preparing data, or no data at all. */
export default function StatusOverlay({ status, offline }: { status: Status | null; offline: boolean }) {
  if (offline && !status) {
    return (
      <Overlay>
        <div className="text-danger">AIRSKY API is not reachable</div>
        <p className="mt-2 text-sm text-slate-400">
          Start the backend with <code className="rounded bg-ink-700 px-1.5 py-0.5 text-sky">make dev</code> (or{' '}
          <code className="rounded bg-ink-700 px-1.5 py-0.5 text-sky">docker compose up</code>) and this page will
          reconnect by itself.
        </p>
      </Overlay>
    )
  }
  if (!status) return null
  const { stage, fraction } = status.progress
  if (stage === 'no data') {
    const src = status.sources.find((s) => s.state === 'offline')
    return (
      <Overlay>
        <div className="text-alert">No replay data yet</div>
        <p className="mt-2 text-sm text-slate-400">{src?.detail ?? 'Download a history day first.'}</p>
        <code className="mt-3 block rounded bg-ink-700 px-3 py-2 text-left text-xs text-sky">
          make download-history DATE=2025-06-17
        </code>
      </Overlay>
    )
  }
  if (stage === 'ready' || stage === 'error') return null
  const label =
    stage === 'backfill'
      ? 'Building the simulated sky & sea'
      : stage === 'loading history'
        ? 'Loading the historical day'
        : stage === 'detecting'
          ? 'Running the detectors over the day'
          : 'Starting up'
  return (
    <Overlay>
      <div className="text-sky">{label}…</div>
      <div className="mx-auto mt-4 h-1.5 w-64 overflow-hidden rounded bg-ink-700">
        <div className="h-full rounded bg-sky transition-all duration-500" style={{ width: `${Math.max(4, fraction * 100)}%` }} />
      </div>
      <p className="mt-3 text-xs text-slate-500">
        {stage === 'backfill'
          ? 'Mock mode generates ~7 hours of history first, so long events (dark ships, meetings at sea) already exist.'
          : 'This happens once; results are stored in DuckDB.'}
      </p>
    </Overlay>
  )
}

function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-ink-950/50 p-6">
      <div className="panel pointer-events-auto max-w-md px-6 py-5 text-center font-mono text-sm">{children}</div>
    </div>
  )
}
