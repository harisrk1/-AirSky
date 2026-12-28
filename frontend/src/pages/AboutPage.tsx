import { Link } from 'react-router-dom'
import { useStatus } from '../hooks/useStatus'
import { INCIDENT_COLOR, INCIDENT_ICON, INCIDENT_LABEL } from '../lib/theme'
import type { IncidentType } from '../api/types'
import { supportUrl } from '../support'

/** About / How it works: ADS-B, AIS, jamming vs spoofing, how each detector works, and the data's limits. */
export default function AboutPage() {
  const { config: c } = useStatus(60000)
  const n = (k: string, d: number | string) => (c?.[k] as number | string | undefined) ?? d
  const support = supportUrl()

  const detectors: { type: IncidentType; how: string }[] = [
    {
      type: 'jamming',
      how: `Aircraft report how good their GPS fix is (NIC and NACp). AIRSKY groups aircraft into hexagons (~22 km across) over ${n('jam_window_minutes', 15)}-minute windows, counts each aircraft once, and calls it degraded when NIC < ${n('jam_nic_threshold', 7)} or NACp < ${n('jam_nacp_threshold', 8)}. The share of degraded aircraft sets the colour: <2% none, 2–10% low, 10–30% medium, >30% high. Fewer than ${n('jam_min_aircraft', 3)} aircraft = no data. An alert needs at least 3 different degraded aircraft.`,
    },
    {
      type: 'spoof_air',
      how: `A position that moves faster than ${Number(n('air_spoof_max_speed_kt', 1200)).toLocaleString()} kt between two reports is physically impossible for an airliner. So is a GPS altitude more than ${Number(n('air_spoof_alt_diff_ft', 1500)).toLocaleString()} ft away from the barometric altitude while GPS integrity is low. Several aircraft “snapping” to the same false spot is the strongest sign.`,
    },
    {
      type: 'spoof_sea',
      how: `Ships faster than ${n('sea_spoof_max_speed_kt', 60)} kn between reports, or reported kilometres inland away from any port. Real-world spoofing often moves many ships to one identical false position — AIRSKY groups those into one incident.`,
    },
    {
      type: 'cross_domain',
      how: `The signature feature. Aircraft and ships use completely different sensors and receivers. When air interference and ship spoofing happen in the same or neighbouring hexagons within ±${n('cross_time_minutes', 30)} minutes, the event is confirmed by both domains and gets a higher confidence than either alone.`,
    },
    {
      type: 'dark_ship',
      how: `A ship that was reporting steadily goes silent for more than ${n('dark_silence_hours', 2)} hours while other ships nearby are still being received. A ship that simply sails out of receiver range (its messages fade first, and nobody else is heard where it went) is a coverage gap, not a dark ship.`,
    },
    {
      type: 'rendezvous',
      how: `Two ships within ${n('rdv_max_distance_m', 500)} m of each other, both slower than ${n('rdv_max_speed_kt', 2)} kn, for at least ${n('rdv_min_duration_minutes', 60)} minutes, more than ${n('rdv_min_offshore_nm', 20)} nm offshore and outside known anchorages. Fishing pairs and tugs/pilots are ignored.`,
    },
    {
      type: 'emergency',
      how: 'An aircraft squawking 7700 (emergency) or 7600 (radio failure) over the sea. AIRSKY lists the five nearest ships with distance and bearing — the ones that could help first.',
    },
  ]

  return (
    <div className="h-full overflow-y-auto bg-ink-950">
      <div className="sticky top-0 z-10 border-b border-ink-700 bg-ink-900/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-2.5">
          <Link to="/" className="font-mono text-sm font-bold tracking-[0.3em] text-sky">
            AIRSKY
          </Link>
          <span className="label">how it works</span>
          <Link to="/" className="ml-auto rounded border border-ink-600 px-3 py-1 text-xs text-slate-300 hover:bg-ink-700">
            ← Map
          </Link>
        </div>
      </div>

      <main className="mx-auto max-w-4xl space-y-10 px-4 py-8 text-[15px] leading-relaxed text-slate-300">
        <section>
          <h1 className="font-mono text-3xl font-bold tracking-[0.25em] text-slate-100">AIRSKY</h1>
          <p className="mt-3 text-lg text-slate-300">
            AIRSKY watches the <span className="text-sky">sky</span> and the <span className="text-sea">sea</span>{' '}
            together over Pakistan, the Arabian Sea and the Gulf — using only free, public, civilian broadcasts — and
            explains GPS jamming, GPS spoofing, dark ships, meetings at sea and emergencies over water in plain language.
          </p>
        </section>

        <section className="grid gap-4 sm:grid-cols-2">
          <Card title="ADS-B — aircraft" color="#22d3ee">
            Airliners broadcast their GPS position, altitude, speed and identity about twice a second on 1090 MHz.
            Volunteers' receivers pick these up and share them (we use <b>adsb.lol</b>, with <b>adsb.fi</b> as backup).
            Each message also says how trustworthy the GPS fix is: <b>NIC</b> (integrity) and <b>NACp</b> (accuracy).
          </Card>
          <Card title="AIS — ships" color="#2dd4bf">
            Ships broadcast their position, speed, course and name on marine VHF. Shore stations hear them up to roughly
            40 nautical miles away (we use <b>aisstream.io</b> for live data). Far out at sea there are no receivers, so
            ships seem to disappear — that is a coverage gap, not something suspicious.
          </Card>
          <Card title="GPS jamming" color="#f59e0b">
            Jamming drowns the weak GPS signal in noise. Receivers lose their fix, so aircraft report very low NIC/NACp.
            It shows up as <i>many aircraft in one area suddenly reporting bad GPS</i> — a statistical pattern, not a
            single report.
          </Card>
          <Card title="GPS spoofing" color="#ef4444">
            Spoofing transmits fake GPS signals, so receivers compute a <i>wrong but confident</i> position. Aircraft and
            ships then report impossible jumps, positions on land, or many vessels at one identical spot.
          </Card>
        </section>

        <section>
          <h2 className="label mb-3">The detectors</h2>
          <div className="space-y-3">
            {detectors.map((d) => (
              <div key={d.type} className="rounded-lg border border-ink-700 bg-ink-900 p-4" style={{ borderLeft: `3px solid ${INCIDENT_COLOR[d.type]}` }}>
                <div className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider" style={{ color: INCIDENT_COLOR[d.type] }}>
                  <span>{INCIDENT_ICON[d.type]}</span> {INCIDENT_LABEL[d.type]}
                </div>
                <p className="mt-1.5 text-[14px] text-slate-300">{d.how}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-sm text-slate-400">
            Every incident carries a 0–100% confidence and the reasons behind it. All thresholds live in one documented
            settings file and can be tuned.
          </p>
        </section>

        <section className="rounded-lg border border-alert/30 bg-alert/5 p-5">
          <h2 className="label mb-2 !text-alert">Limits — please read</h2>
          <ul className="list-disc space-y-1.5 pl-5 text-[14px] text-slate-300">
            <li>
              <b>No data is not “all clear”.</b> Hatched areas on the map had no (or too few) aircraft or ships to judge.
              Pakistan, Iran and the open Arabian Sea have few volunteer receivers.
            </li>
            <li>ADS-B and AIS are self-reported: transponders can be faulty, switched off or deliberately falsified.</li>
            <li>Some aircraft have older avionics that always report low accuracy; AIRSKY needs several aircraft before alerting.</li>
            <li>Mock mode uses simulated aircraft and ships with scripted events (clearly labelled SIMULATED). In replay mode the aircraft are real but the ships are simulated, because there is no free historical AIS.</li>
            <li>Automated detections are leads for awareness, not proof. Verify before acting.</li>
          </ul>
        </section>

        <section>
          <h2 className="label mb-2">Scope &amp; ethics</h2>
          <p className="text-[14px] text-slate-300">
            AIRSKY is defensive and informational: interference awareness, maritime safety, search and rescue and
            education. It uses only openly licensed public data, respects providers' rate limits and drops aircraft whose
            owners asked not to be displayed (LADD / PIA). It has no features for targeting or for tracking individuals.
          </p>
        </section>

        {support && (
          <section>
            <h2 className="label mb-2">Support</h2>
            <p className="text-[14px] text-slate-300">
              AIRSKY is free, independent and has no ads. If it is useful to you,{' '}
              <a className="text-sky hover:underline" href={support} target="_blank" rel="noopener">
                you can support the project
              </a>
              .
            </p>
          </section>
        )}

        <footer className="border-t border-ink-700 pt-5 text-[12.5px] text-slate-400">
          <h2 className="label mb-2">Data sources &amp; attribution</h2>
          <ul className="space-y-1">
            <li>Aircraft: <a className="text-sky hover:underline" href="https://www.adsb.lol/" target="_blank" rel="noreferrer">adsb.lol</a> — live API and daily history, © adsb.lol contributors, <a className="text-sky hover:underline" href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL 1.0</a>; <a className="text-sky hover:underline" href="https://adsb.fi/" target="_blank" rel="noreferrer">adsb.fi</a> open data (non-commercial).</li>
            <li>Ships: <a className="text-sea hover:underline" href="https://aisstream.io/" target="_blank" rel="noreferrer">aisstream.io</a> (live, API key required).</li>
            <li>Basemap: <a className="text-sky hover:underline" href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>, © <a className="text-sky hover:underline" href="https://openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a>, data © <a className="text-sky hover:underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>.</li>
            <li>Land, coastlines and countries: <a className="text-sky hover:underline" href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">Natural Earth</a> (public domain). Airports: <a className="text-sky hover:underline" href="https://ourairports.com/data/" target="_blank" rel="noreferrer">OurAirports</a> (public domain).</li>
            <li>Hexagonal grid: <a className="text-sky hover:underline" href="https://h3geo.org/" target="_blank" rel="noreferrer">H3</a> (Apache 2.0).</li>
          </ul>
        </footer>
      </main>
    </div>
  )
}

function Card({ title, color, children }: { title: string; color: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-900 p-4">
      <h3 className="font-mono text-xs font-bold uppercase tracking-widest" style={{ color }}>
        {title}
      </h3>
      <p className="mt-2 text-[14px] text-slate-300">{children}</p>
    </div>
  )
}
