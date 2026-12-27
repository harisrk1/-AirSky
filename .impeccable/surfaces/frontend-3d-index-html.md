---
version: 1
slug: "frontend-3d-index-html"
primary_target: "frontend/3d/index.html"
related_targets: []
---

# Surface: AIRSKY in 3D (`/-AirSky/3d/`)

- **Scope:** new standalone page in the existing frontend package (`frontend/3d/index.html`, code in `frontend/src/globe/`), shipped next to the map demo on GitHub Pages; linked both ways with the map.
- **Mode:** Experience (the work leads; chrome recedes). Story first, then a free-explore globe.
- **Audience:** recruiters and LinkedIn visitors, mostly on phones, no aviation background (PRODUCT.md).
- **Job:** in under a minute, understand what AIRSKY detects and believe the work is rigorous; then explore or open the map / case study / code.
- **Proof:** the real 17 June 2025 sample (12:00–24:00 UTC = 17:00–05:00 PKT) rendered on the globe; story numbers are computed from the same exported data; ships and "confirmed by air & sea" come from the simulated world and are labelled simulated.
- **Constraints:** static hosting; WebGL with a non-WebGL fallback; `prefers-reduced-motion` path; 60 fps target on a recent phone; the existing map demo URL stays unchanged.
- **Build path:** code-first (no image generation in this session; not saved as a preference).

## Direction contract

- **THESIS:** The planet is the product shot. One scroll flies a visitor from orbit to the Gulf and lets them watch GPS interference rise out of a real night of flights, refusing the category default: a dashboard screenshot under a tagline.
- **OWN-WORLD:** The night side of Earth seen from orbit, rendered like an Apple product film. Blue-black ocean, land as a fine field of graphite dots with hairline coasts, one thin true-blue atmospheric limb. Aircraft are warm-white pinpoints with fading contrails; interference rises as hexagonal light columns in Apple's dark-mode system yellow, orange and red; simulated ships are system-teal. The UI is pure black, large white Geist display type with tight tracking, #86868b secondary grey, pill buttons, hairline rules. No cards, no glass, no gradient text.
- **STORY:** Aircraft grade their own GPS → 17 June 2025, the Gulf: columns rise as the night plays → the longest episode, measured → an impossible jump drawn across the sky → simulated ships confirm the aircraft → gaps shown as "no data", never "clear" → false alarms cut 403 → 79 → "Explore the globe", or open the map, the case study or the code.
- **FIRST VIEWPORT:** Full-bleed WebGL Earth from high orbit, the Arabian Sea centred low and the Gulf glinting with aircraft lights; a hairline top bar with the AIRSKY wordmark left and "Explore", "Map", "Code" text links right; a centred two-line display headline (max 6rem) with one line of subcopy and a scroll cue below; "Explore the globe" pill is the always-visible primary action in the bar.
- **FORM:** seed: none (pinned) — the author's words: "fully animated 3D immersive web app", "fully smooth apple style"; flow confirmed as "Story, then explore".
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

## Signature interaction and motion grammar

- **Signature:** scroll scrubs story time; the night of 17 June plays forward under the visitor's thumb while columns grow and fade, and the camera glides on damped, eased keyframes (no scroll hijack; native scroll, smoothed scene).
- **Motion grammar:** one continuous camera move per chapter, exponential ease-out arrivals; copy reveals by opacity and a short blur-to-sharp, tied to scroll; numbers tick only when they are the subject.

## Open decisions

- None blocking. Explore mode feature list: orbit, zoom, time scrubber with play, Real day / Simulation switch, layer toggles, tap a column for details.
