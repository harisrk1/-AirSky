# Case study — finding GPS interference in public flight and ship data

*How AIRSKY was built and tuned, and what it found on a real day.*

## The question

GPS interference — **jamming** (drowning the signal) and **spoofing** (faking it) — is now routine
around the Gulf and the Pakistan–India region. It is a safety problem for airliners and ships, but it
is invisible unless someone looks for it. Can free, public, crowd-sourced broadcast data reveal where
and when it happens, and can aircraft and ships **confirm each other**?

## The data

| Source | What it gives | Catch |
|---|---|---|
| **ADS-B** via adsb.lol (live + daily archive) | ~2 reports/s per aircraft: position, altitudes, and **NIC / NACp** — the aircraft's own estimate of how good its GPS fix is | Volunteer receivers: dense in the Gulf, sparse over Pakistan, Iran, the open sea |
| **AIS** via aisstream.io | Ship position, speed, course, name | Shore receivers only reach ~40 nm offshore; no free historical archive |

One real day (17 June 2025) is **3.5 GB** of compressed global data; AIRSKY streams through it
without unpacking and keeps the **1.73 million positions / 2,246 aircraft** inside the focus region.

## The approach

1. **A common grid.** Every position is put into an H3 hexagon (~22 km across). Hexagons make
   "same place" well defined for both domains.
2. **Count aircraft, not messages.** In each hexagon and 15-minute window, each aircraft counts once;
   it is "degraded" if most of its reports there had NIC < 7 or NACp < 8. The share of degraded aircraft
   gives none / low / medium / high — and fewer than 3 aircraft gives **no data**, never "clear".
3. **Physics checks** for spoofing: airliners can't do 1,200 kt; ships can't do 60 kn or sail inland.
4. **Cross-domain confirmation:** air interference + ship spoofing in the same or neighbouring
   hexagons within ±30 min → one incident with combined confidence. Two independent sensor
   systems agreeing is much stronger evidence than either alone.
5. **Plain language.** Every incident becomes a sentence a non-specialist can act on, in Pakistan time.

## What it found on 17 June 2025 (real data)

- **25 GPS-interference episodes**, the longest **4 h 25 min**.
- Most affected: **Gulf of Oman near Muscat** (290 degraded-aircraft sightings; at times *every*
  aircraft in a hexagon was degraded), then the Persian Gulf off Dubai and Abu Dhabi, and Fujairah.
- **79 spoofing indications** from aircraft: 53 impossible position jumps (the largest 411 nm between
  two reports) and 26 GPS-altitude anomalies.

This is consistent with the widespread GNSS interference publicly reported across the Gulf during the
Israel–Iran conflict that week — found here from first principles, with public data only.

## Where the first version was wrong — and how the numbers changed

Tuning against real data was the most valuable part of the project.

| Problem found | Fix | Effect |
|---|---|---|
| Jamming alerts for "1 of 4 aircraft" | An alert needs ≥ 3 *different* degraded aircraft; flickering areas re-open instead of creating new alerts | 417 → 102 jamming incidents |
| One aircraft crossing four hexagons was counted as four degraded aircraft | Count **unique** aircraft across an area | 102 → 25 incidents, and a false alarm near Mumbai disappeared |
| GPS altitude 2,000+ ft above pressure altitude flagged as spoofing | On a hot Gulf summer day that offset is *normal*. Compare against each aircraft's **own baseline** instead, and require ≥ 2 reports | 403 → 79 spoofing indications |
| Ships sailing out of receiver range flagged as "dark" | A ship going dark keeps reporting steadily until it stops; a ship leaving range **fades** first. Check its reception rate in the last hour and half-hour, and whether other ships are heard where it should be now | 13 → 1 dark ship (the scripted one) |
| The above worked for one test run but not every run | Re-ran the scripted scenario at **8 different start times** | Every run now yields exactly the intended incidents |

**Lesson:** a detector is only as good as its false-alarm rate. Every rule in AIRSKY now has a
"guards against" column in the README, and the tests include negative controls — sea spoofing
with no air interference must **not** be confirmed; a ship leaving coverage must **not** be dark.

## Engineering in brief

- **Python / FastAPI** backend, **DuckDB** for analytics (a whole day aggregates in milliseconds),
  **React + MapLibre + deck.gl** frontend, WebSocket push for live mode.
- **One pipeline** for live, replay and simulation, so historical and live results can't drift apart.
- A **synthetic world** (ships on coastline-checked sea lanes, realistic receiver coverage, scripted
  events) lets the whole system run — and be tested — with no internet and no API keys.
- **Respectful of free services**: adsb.lol's 500-requests/day free quota is spread across the day;
  gaps are filled from a second provider; rate-limit headers and `Retry-After` are honoured.
- **Quality gates**: 48 backend + 18 frontend tests, ruff, mypy, oxlint, strict TypeScript, and a
  GitHub Actions pipeline that also builds and smoke-tests the Docker image.

## Telling it to people who don't read dashboards

The map answers an analyst's questions; a recruiter or a curious reader needs the story first. So the same
exported data also drives a [3D scroll story](https://harisrk1.github.io/-AirSky/3d/) (three.js, no
framework): the camera flies from orbit to the Gulf of Oman while the night of 17 June 2025 plays out as
moving aircraft lights and columns of interference, then hands over the globe to explore. Every number in
its text (3 h 30 min, 411 nm, 15,696 knots) is filled from the data rather than typed in, so the story
cannot drift from what the detectors found, and the one chapter with ships says on screen that it is
simulated.

## Limits and next steps

- Coverage gaps are the biggest limit — and AIRSKY shows them rather than hiding them.
- ADS-B alone cannot always separate jamming from spoofing; the cross-domain check helps.
- Next: historical AIS (paid sources) for real-day sea confirmation; per-receiver coverage maps;
  alert subscriptions (e-mail / Telegram) for ports and airlines in the region.
