# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** recruiters and LinkedIn visitors who arrive from the author's post (often on a phone) and decide within seconds whether the work is impressive. They have no aviation or maritime background; the story must land without jargon. (Confirmed 2026-12-27.)
- **Secondary:** aviation, maritime and GNSS specialists who dig into the method, the detectors and the numbers through the map demo, the case study and the code.

## Product Purpose

AIRSKY is a sky-and-sea domain-awareness tool for Pakistan, the Arabian Sea and the Gulf (lat 5–40, lon 45–80). It reads the free, public broadcasts of aircraft (ADS-B) and ships (AIS) and detects GPS jamming, GPS spoofing, dark ships, mid-sea rendezvous and emergencies over water, and writes each finding as a plain-language alert in Pakistan time. It is a portfolio project: success means a visitor understands the mechanism and the real findings in under a minute and trusts that the work is rigorous.

## Positioning

- Every airliner reports how much it trusts its own GPS (NIC / NACp); AIRSKY turns that self-assessment into an interference map, counting aircraft rather than messages.
- **Confirmed by air & sea:** when aircraft lose GPS and nearby ships report impossible positions at the same place and time, two independent sensor systems back one alert.
- **Honest about what it cannot see:** fewer than 3 aircraft in an area shows as "no data", never "clear".
- **Tuned against reality:** rules were corrected against a real day of data (403 → 79 spoofing indications, 417 → 25 jamming incidents).

## Operating Context

- The live product runs as a FastAPI + DuckDB backend with a React map (live, replay and simulation modes).
- The public demo is static, on GitHub Pages at `https://harisrk1.github.io/-AirSky/`, built by `.github/workflows/demo.yml` from `scripts/export_demo.py`. That link has already been shared publicly and must keep working unchanged.
- The 3D experience is a new page at `/-AirSky/3d/`, linked both ways with the map demo.

## Capabilities and Constraints

- Data: only public, civilian, openly licensed sources (adsb.lol, ODbL — attribution required; aisstream.io). No scraping behind logins, no bypassing rate limits.
- Defensive and informational only: no targeting, no weapons, no tracking of individuals.
- The real day (17 June 2025, 12:00–24:00 UTC sample) has **aircraft only**: no free historical AIS exists. Anything involving ships, including "confirmed by air & sea", comes from the scripted simulated world and must be labelled as simulated.
- Static hosting: no backend for the public pages; data is pre-computed JSON.
- Times shown to people are in Pakistan time (PKT, UTC+5).
- Terminology: jamming, spoofing, interference episode, degraded aircraft, no data, dark ship, rendezvous, confirmed by air & sea.

## Brand Commitments

- Name: **AIRSKY** (all capitals).
- The author's binding words for the 3D page: "fully animated 3D immersive web app", "fully smooth apple style".
- Built with Claude Code as the author's AI pair programmer; the author presents it that way.

## Evidence on Hand

- Real-day sample: `data/samples/adsb_2025-06-17_sample.parquet` (17 June 2025, 12:00–24:00 UTC).
- Full-day findings (`docs/CASE_STUDY.md`): 3.5 GB of compressed global data → 1.73 million positions from 2,246 aircraft in the region; 25 GPS-interference episodes; longest 4 h 25 min, Gulf of Oman near Muscat; 79 spoofing indications (53 impossible jumps, largest 411 nm; 26 GPS-altitude anomalies).
- Tuning record: 403 → 79 spoofing, 417 → 102 → 25 jamming incidents, 13 → 1 dark ships (simulation), 8/8 scripted start times correct.
- Simulated scenario: 99% "confirmed by air & sea" incident, emergency over water with nearest ships, dark ship, rendezvous.
- Quality: 48 backend + 18 frontend tests, ruff, mypy, oxlint, CI.
- No testimonials, users, customers or press exist; none may be invented.

## Product Principles

1. Prove with the real day; label every simulated thing as simulated.
2. Plain language first, numbers second, method third.
3. Show the gaps: absence of data is never presented as safety.
4. Fewer, better alerts: trust is the product.

## Accessibility & Inclusion

- Respect `prefers-reduced-motion` with an intentional, readable alternative.
- Works on phones (most LinkedIn traffic) and desktops; keyboard reachable controls; readable contrast on dark backgrounds.
