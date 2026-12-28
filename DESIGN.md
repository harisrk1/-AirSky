---
name: AIRSKY in 3D
description: A scroll-driven night-side globe story about GPS interference over the Gulf, then a free-explore globe.
colors:
  black: "#000000"
  ink: "#f5f5f7"
  dim: "#a1a1a6"
  mute: "#86868b"
  hairline: "rgba(255, 255, 255, 0.12)"
  hairline-hover: "rgba(255, 255, 255, 0.28)"
  link-blue: "#2997ff"
  action-blue: "#0071e3"
  action-blue-hover: "#0077ed"
  panel: "#0b0b0d"
  track-grey: "#3a3a3c"
  ground-scrim: "rgba(0, 0, 0, 0.72)"
  degraded-yellow: "#ffd60a"
  medium-orange: "#ff9f0a"
  high-red: "#ff453a"
  ship-teal: "#64d2ff"
  ship-spoofed: "#b4ecff"
  aircraft-warm-white: "#fff3df"
  clean-blue: "#9ec7ff"
  no-data-grey: "#9e9ea8"
  ocean: "#03060c"
  land-dot: "#3f4a5c"
  land-dot-region: "#7d8aa0"
  limb-rim: "#1f4f9e"
  coastline: "#5d6b82"
  atmosphere: "#2f6fe0"
typography:
  display:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(2.75rem, 6.6vw, 6rem)"
    fontWeight: 650
    lineHeight: 1
    letterSpacing: "-0.038em"
  headline:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(2.25rem, 4.6vw, 4.25rem)"
    fontWeight: 650
    lineHeight: 1.04
    letterSpacing: "-0.032em"
  lede:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(1.0625rem, 0.6vw + 0.9rem, 1.3125rem)"
    fontWeight: 500
    lineHeight: 1.45
    letterSpacing: "-0.005em"
  action:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 500
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 600
    letterSpacing: "-0.01em"
  aside:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  wordmark:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 650
    letterSpacing: "0.08em"
  label:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    fontFeature: "\"tnum\" 1"
  caption:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.5
  place-country:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 500
    letterSpacing: "0.16em"
  micro:
    fontFamily: "Geist Variable, Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 400
rounded:
  hex-key: "2px"
  focus: "6px"
  note: "12px"
  notice: "16px"
  panel: "18px"
  dock: "24px"
  pill: "980px"
spacing:
  pad: "max(6vw, 24px)"
  bar: "52px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "48px"
components:
  pill:
    backgroundColor: "{colors.action-blue}"
    textColor: "#ffffff"
    typography: "{typography.action}"
    rounded: "{rounded.pill}"
    padding: "0 26px"
    height: "48px"
  pill-hover:
    backgroundColor: "{colors.action-blue-hover}"
  pill-small:
    backgroundColor: "{colors.action-blue}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "30px"
  chip:
    backgroundColor: "{colors.ground-scrim}"
    textColor: "{colors.dim}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "34px"
  chip-hover:
    textColor: "{colors.ink}"
  segment:
    backgroundColor: "{colors.ground-scrim}"
    textColor: "{colors.dim}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "3px"
  segment-active:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.black}"
    rounded: "{rounded.pill}"
    height: "28px"
  info-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.panel}"
    padding: "18px 20px 16px"
    width: "min(300px, calc(100vw - 2 * var(--pad)))"
  dock:
    backgroundColor: "rgba(0, 0, 0, 0.78)"
    textColor: "{colors.dim}"
    typography: "{typography.label}"
    rounded: "{rounded.dock}"
    padding: "12px 18px 10px 12px"
    width: "min(720px, calc(100vw - 2 * var(--pad)))"
  dock-play:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.black}"
    rounded: "50%"
    size: "44px"
  sim-badge:
    textColor: "{colors.ship-teal}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
---

# Design System: AIRSKY in 3D

Scope: the 3D story page only (`frontend/3d/index.html`, served at `/-AirSky/3d/`; styles in `frontend/src/globe/styles.css`; behaviour in `frontend/src/globe/*.ts`). The 2D React map app elsewhere in `frontend/src` has its own look and is not covered here.

## Overview

**Creative North Star: "The Night-Side Product Film"**

The planet is the product shot. The page is pure black, and a WebGL Earth fills it: the night side seen from orbit, a blue-black ocean, land drawn as a fine field of graphite dots with hairline coasts, and one thin blue atmospheric limb. Over it, large white Geist display type with tight tracking tells one story, chapter by chapter, while native scroll scrubs the night of 17 June 2025 forward. The camera never cuts in the normal path; it glides between chapter keyframes on a damped copy of the scroll position, and the words fade with the real scroll position so they never lag the thumb.

The data is the colour. Everything that is not data is black, white or one of three greys; the only chroma on the page comes from what AIRSKY measured: warm-white aircraft pinpoints with fading trails, interference rising as hexagonal light columns in the dark-mode system yellow, orange and red, and teal for ships, which are simulated and say so wherever they appear. Blue is reserved for the atmosphere, links, focus and the one primary action.

Chrome recedes. A 52px hairline-free top bar fades from 78% black to nothing; controls in explore mode are pill outlines on a 72% black ground; there are no cards in the story and no gradient text. Provenance is part of the design, not a footer afterthought: aircraft from adsb.lol (ODbL), land from Natural Earth, ships simulated, times in Pakistan time.

**Key Characteristics:**
- Full-bleed WebGL globe on `#000`, one fixed canvas behind everything.
- White Geist display type, weight 650, negative tracking; grey ledes with white emphasis.
- Colour only from the data: yellow, orange, red interference; warm-white aircraft; teal simulated ships.
- Scroll is native; the scene follows a damped copy of it and the copy fades on the real one.
- Pills everywhere a thing can be pressed; hairline rules everywhere a thing is separated.
- Every simulated element is labelled simulated, and every data layer carries its source.

## Colors

A black-and-white stage with the data as its only colour.

### Primary
- **Action Blue** (#0071e3, hover #0077ed): the filled "Explore the globe" pill, in the bar and at the end of the story. The only filled colour control.
- **Link Blue** (#2997ff): text links, the `.more` arrow links, focus outlines (2px, 3px offset) and the range-thumb focus ring; text selection uses it at 38% alpha.

### Data (the globe and its legends)
- **Degraded Yellow** (#ffd60a): low-level interference columns, degraded aircraft lights, the "Degraded GPS" key, warning values in the info panel.
- **Medium Orange** (#ff9f0a): medium-level columns, the ships' spoofed-position arcs, the "Interference" layer dot, the "Spoofed position" key.
- **High Red** (#ff453a): high-level columns, emergency aircraft, the aircraft position-jump arc.
- **Aircraft Warm White** (#fff3df): normal aircraft heads and trails; column caps lift toward a warm white (#fff5e0) at the top.
- **Ship Teal** (#64d2ff): simulated ships, the "Simulated data" badge and the explore sim note; a spoofed ship brightens to **Ship Spoofed** (#b4ecff) rather than changing hue.
- **Clean Blue** (#9ec7ff): cells checked and clean, drawn as a faint even fill (the legend key at 35% alpha).
- **No-Data Grey** (#9e9ea8, in CSS and in the shader alike): no-data cells, drawn as screen-space diagonal hatching.

### Globe materials
- **Ocean** (#03060c), **Land Dot** (#3f4a5c), **Land Dot, region** (#7d8aa0, the AIRSKY box drawn brighter), **Coastline** (#5d6b82 at 32% opacity), **Limb Rim** (#1f4f9e), **Atmosphere** (#2f6fe0, additive back-face shell at r = 1.09, strength 0.75). A field of 1,400 stars sits behind.

### Neutral
- **Black** (#000000): the page, the canvas clear colour, the footer ground, the inline head background that prevents a white flash.
- **Ink** (#f5f5f7): headlines, emphasis inside ledes, active toggles, the active segment and the play button ground.
- **Dim** (#a1a1a6): ledes, nav links, chip and toggle text, the HUD count.
- **Mute** (#86868b): asides, footer, the scroll cue, hints, info-panel terms, inactive toggles, the dock credit.
- **Hairline** (rgba(255,255,255,0.12); 0.28 on hover): every border and rule.
- **Panel** (#0b0b0d): the opaque info panel and the no-WebGL notice. **Track Grey** (#3a3a3c): range track and scrollbar thumb.

### Named Rules
**The Data Is The Colour Rule.** Chroma appears only where it encodes something measured or simulated; chrome stays black, white and grey, and blue is held for the atmosphere, links, focus and the one primary action.

**The Simulated Is Teal Rule.** Ships and anything sourced from the scripted simulation carry teal and the word "simulated" (HUD badge, explore note, dock credit, info note). Real-day data never wears teal.

**The Gaps Are Never Clear Rule.** No-data cells are hatched grey and checked cells are faint blue; a blank patch must never read as safe sky, so coverage is on by default in explore.

## Typography

**Display, Body and Label Font:** Geist Variable (self-hosted via `@fontsource-variable/geist`), falling back to Geist, `ui-sans-serif`, `system-ui`, `-apple-system`, Segoe UI, sans-serif. One family for everything; hierarchy comes from size, weight 650 versus 500/400, tracking and the three greys. Antialiased, `optimizeLegibility`; headings use `text-wrap: balance`, ledes `text-wrap: pretty`, and every changing number uses tabular figures.

### Hierarchy
- **Display** (650, clamp(2.75rem, 6.6vw, 6rem), line-height 1, -0.038em, max 11ch): the hero headline only.
- **Headline** (650, clamp(2.25rem, 4.6vw, 4.25rem), line-height 1.04, -0.032em): one per chapter; facts computed from the data are spliced into it.
- **Lede** (500, clamp(1.0625rem, 0.6vw + 0.9rem, 1.3125rem), line-height 1.45, -0.005em, Dim; max 34rem, 36rem centred): the chapter sentence. `strong` inside it changes colour to Ink at the same weight.
- **Aside** (400, 0.9375rem, line-height 1.5, Mute; 0.875rem on narrow screens): legends and method notes.
- **Action** (500, 1.0625rem, -0.01em): the large pill and `.more` links.
- **Title** (600, 1.0625rem, -0.01em): the info panel heading.
- **Wordmark** (650, 0.9375rem, +0.08em): "AIRSKY", always capitals.
- **Label** (400/500, 0.8125rem, tabular): nav, chips, toggles, HUD, dock readout, hint, scroll cue.
- **Caption** (0.75rem, line-height 1.5–1.6): footer, info note, explore sim note, sea and city labels.
- **Micro** (0.6875rem): dock credit; country labels at 500, +0.16em, uppercase.

## Layout

One fixed canvas (`inset: 0`, `100lvh`) at z 0, place labels and side veils at z 1, story at z 2, HUD at z 3, explore at z 10, bar at z 20, no-WebGL notice at z 30.

- **Edge padding:** `--pad` = max(6vw, 24px) on every horizontal edge. **Bar:** `--bar` = 52px plus `env(safe-area-inset-top)`.
- **Chapters:** each is a tall section (220vh; hero 200vh; end 130vh) holding a sticky, full-height (`100svh`) copy block, padded `calc(52px + 24px) var(--pad) 48px`. Copy alternates left and right (max 34rem); the hero and the end are centred (max 46rem), top-anchored at `calc(52px + 6vh)`.
- **Globe placement:** each keyframe slides the globe across the screen (`sx`, `sy` as viewport fractions, ±0.15–0.2) to the side away from the copy, and a 0.8 → 0.62 → 0 black side veil (to 56% width) fades in on the copy's side as the globe moves.
- **Explore:** back button top-left at `bar + 12px`; fly-to chips below it at `bar + 60px`; data segment, sim note and layer toggles stacked right (max 260px); info panel bottom-right at 104px; hint centred at 124px; dock centred at the bottom (max 720px).
- **Breakpoints:** `max-aspect-ratio: 17/20` is the single layout switch (tall, narrow screens): nav links and side veils hide (the Explore pill stays), all copy top-aligns over a 0.86 black top gradient that the script sizes to end 90px past the last line (`--scrim`, set in `Story.boxFor`), the HUD centres, fly-to chips become a horizontal scroller above the dock at 128px, toggles shrink to 30px, the hint hides, the info panel lifts to 176px, and the camera uses each keyframe's narrow overrides (globe pushed lower with `sy` ~0.17–0.24, slightly farther). `max-width: 420px` only tightens button padding. Short screens (`max-height: 540px`, not narrow: a phone held sideways) shrink the type (h1 up to 3.5rem, h2 up to 2.5rem, lede 0.9375rem) and keep the words to 48% of the width, inside the veil; on short screens and phones under 720px tall, the tuning prose under "Fewer, better alerts" (`.aside--prose`) is left to the case study.
- **Spacing rhythm:** 8, 12, 16, 24 and 48px recur, with 6/7/10/18 for fine optical gaps (key swatches, chip gaps, CTA row 18 × 30px).

## Elevation & Depth

Depth comes from the globe and from light, not from surfaces. The UI is flat: grounds are translucent black (0.72 for controls, 0.78 for the dock, gradients for the bar and veils) so the planet shows through without blur; the explore sim note sits on the same 0.72 ground. Light is additive on the globe: columns, lights, arcs and the atmosphere all use additive blending.

**Shadow Vocabulary**
- `0 18px 48px rgba(0, 0, 0, 0.6)`: the info panel only, the one surface that floats over the globe.
- `0 0 2px #000, 0 0 8px #000` (country) and `0 0 2px #000, 0 0 3px #000, 0 0 10px #000` (sea, city): tight dark halos that lift place names off dots, hatching and columns.
- `0 0 0 3px #000, 0 0 0 5px #2997ff`: the range thumb's focus ring.

**The Light Not Lift Rule.** Things on the globe glow; things over the globe sit on translucent black. Only the info panel casts a shadow.

## Shapes

- **Pills** (980px) for every pressable control: primary and small pills, chips, segments, toggles, the back button, the skip link, the sim badge.
- **Circles** for the play button (44px), the info close (30px), legend and layer dots (8px), the range thumb (16px) and city markers (3px).
- **Rounded panels:** dock 24px, info panel 18px, no-WebGL notice 16px, explore sim note 12px; focus outlines 6px.
- **Hexagons** for anything that stands for a map cell: the Low/Medium/High, Checked-clean and No-data keys are 11 × 10px clip-path hexagons with 2px rounding, matching the H3 cells on the globe. No-data is a 135° stripe (1.5px on, 2px off), echoing the shader's screen-space hatching.
- **Hairlines** (1px, Hairline colour) for every border and divider; icons are inline SVG strokes at 1.4–1.5px with round caps and joins (scroll arrow, chevrons, close cross) or solid play/pause glyph paths.

## Components

### Pill (primary action)
Confident and singular. Action Blue fill, white 1.0625rem/500 text, 48px tall, 26px side padding; the bar variant is 30px tall, 14px padding, 0.8125rem. Hover moves to #0077ed (0.2s); press scales to 0.97 on the house curve; disabled at 40% opacity. The bar pill fades out when explore opens.

### Arrow link (`.more`)
Link Blue text at 1.0625rem with a 7 × 12 chevron that slides 3px right on hover (0.25s). Used for "Open the 2D map" and "Read the case study".

### Chip, toggle and back button
Quiet outlines on the globe. 34px pill, 1px hairline, 72% black ground, Dim 0.8125rem text, 8px icon gap. Hover: Ink text, 0.28 hairline. The back button is always Ink. Layer toggles carry a flat 8px dot in the layer colour (aircraft warm white, interference orange, ships teal, coverage grey); `aria-pressed="false"` drops the text to Mute and the dot to 25%. The Ships toggle exists only in the simulation.

### Segment (Real day / Simulation)
A 3px-padded pill track with hairline and 72% black ground; the pressed option is an Ink pill with black text at 28px tall. Simulation stays disabled (40%, progress cursor) until its data loads.

### Info panel
The one opaque surface. Panel #0b0b0d, hairline border, 18px radius, the panel shadow, max 300px. Title (1.0625rem/600), a two-column `dl` (Mute terms, Ink right-aligned tabular values; Degraded, Spoofed, High and Medium turn Degraded Yellow), then a hairline-topped caption note naming the source ("Position reports from adsb.lol (ODbL).", "Simulated aircraft.", "Simulated ship. No free live AIS feed covers this area."). Escape closes it before it closes explore.

### Dock (time)
Bottom-centred, 24px radius, 78% black, hairline. A 44px Ink play button (scale 0.94 on press) spans two rows; a 3px Track Grey range with a 16px Ink thumb; the clock ("17 Jun · 17:05 PKT", or "Simulation · 17:05" with no date) in Ink 500 and the degraded-aircraft count in Dim; a micro credit line that switches between "Aircraft: adsb.lol (ODbL) · Land: Natural Earth" and "Aircraft and ships simulated · Land: Natural Earth". Play runs at 8 data minutes per second and loops.

### HUD (story time readout)
Bottom-left (centred on narrow screens), 0.8125rem tabular: Ink 500 clock, Dim count, and in simulated chapters a teal-outlined (50% teal hairline) "Simulated data" pill badge that replaces the count. Its opacity is driven per frame by the chapter keyframes.

### Legend keys
Inline in asides: Dim label with a flat 8px dot (aircraft, degraded, ship, spoofed) or an 11 × 10 hexagon (levels, clean, no data).

### Place labels (signature)
Crisp HTML text that follows the globe, never baked into the texture. Eight countries (Micro, uppercase, +0.16em, Ink at 80%), three seas (Caption, #b0b0b5 at 95%, +0.01em) and seven cities (Caption, Ink at 86%, hanging right of a 3px dot). Each class appears in its own camera-distance band (countries from dist 3.2 → 2.2 and out again below 0.2; seas 2.6 → 1.6; cities inside 1.1 → 0.6), fades with how squarely it faces the camera, steps aside from the copy's half of the screen, from the measured box around the words on screen (`Story.textBox`, which also masks the coverage hatching) and from the HUD band, never overlaps an already-placed label (seas placed first, then countries, then cities), and is hidden rather than clipped within 6px of the side edges or 12px of the top and bottom.

### The globe layers (signature)
- **Aircraft:** additive point sprites at flight altitude, 7px heads and 3px trails (24 points, 40s apart), up to 900 visible; flagged turn yellow, emergencies red; focus dims the rest.
- **Ships (simulated):** teal sprites at sea level, 7.5px heads, 2.6px trails (8 points, 3 min apart), up to 400.
- **Interference columns:** instanced H3 hexagonal prisms (~45km), height by aircraft affected, colour mixed yellow → orange → red by level, an additive glow pass, a warm-white cap. Height scales down to 30% minimum as the camera closes in (dist / 0.32). In the alerts chapter a tally mode sums the night, every flagged cell giving way to its incident.
- **Coverage tiles:** Clean Blue faint fill for checked cells; grey screen-space hatching (6px period at device pixel ratio) for no data; both thinned from behind the copy. In explore they are drawn at 0.7 (clean) and 0.5 (no data) of the layer's strength, quieter than in the chapter about them.
- **Arcs:** a lifted tube drawn in from start to end with a whitening head, plus end markers: red for the aircraft position jump, orange (90% alpha) for each ship's jump to the false spot.

## Motion

(Motion is not a canonical DESIGN.md section; its tokens live in the sidecar. The behaviour is recorded here because the page is an Experience surface and motion is its grammar.)

- **House curve:** `cubic-bezier(0.16, 1, 0.3, 1)` (`--ease`, an exponential ease-out) for every CSS transition and keyframe except explore leaving, which uses `cubic-bezier(0.45, 0, 0.55, 1)` over 0.35s.
- **Arrival:** the canvas fades in over 1.6s after its first frame; the planet swings in from deep space over 3.2s (quartic ease-out from lat 8, lon 22, distance 9); hero copy rises 22px from a 6px blur over 1.4s, staggered 0, 0.18s and 0.9s; the scroll cue nudges twice (2.4s, after 1.8s) and then stops.
- **Hero life:** story time drifts forward on its own at 90 data seconds per second in a 30-minute loop (aircraft fade at the wrap), and the globe sways ±2.2° of longitude on a 13s sine; both stop once the visitor scrolls into chapter 1's flight.
- **Scroll scene:** the scene follows a damped copy of the scroll position (exponential, rate 6.5/s). Inside a chapter it moves linearly with scroll; between chapters the flight uses ease-in-out cubic.
- **Scroll-driven copy fades:** where `animation-timeline: view()` is supported (`.sda`), each chapter is a `view-timeline` and its copy runs `copy-in` (opacity 0 → 1, lift 28px → 0) and its children `copy-out` (1 → 0, 0 → -28px) on the compositor, over pixel ranges (`--i0/--i1/--o0/--o1`) that `Story.measureFades` writes on resize and every 30 frames. The fade-in spans clamp(20% of viewport, 110, 220)px from where the headline rests; the fade-out spans clamp(30% of viewport, 160, 300)px and finishes 4px before the headline reaches the bar. The hero only fades out (between 38% and 60% of its scroll); the end chapter never fades out. Fully faded copy is set `visibility: hidden` so it cannot be clicked or focused. Without scroll timelines, the same ranges are computed per frame in script with a 14/s smoothing and a cap so words never reach the bar visible.
- **Explore cross-fade:** story, footer, HUD and bar pill fade out over 0.4s then become hidden; explore fades in over 0.6s after 0.12s, so the two sets of words never stack; the scene blends toward the explore view at rate 4/s. Explore camera damping is 9/s, layer toggles fade at 6/s, drag inertia decays at 3.2/s; the hint fades over 0.8s on first touch.
- **Micro:** colour and border transitions 0.2s; pill press 0.97, play press 0.94; arrow nudge 3px over 0.25s.
- **Reduced motion:** no camera flights; each chapter holds its mid-chapter shot and cuts to the next with a 420ms canvas dip (opacity 0.2 → 1, ease-out), and the same dip marks explore entry, exit and fly-to jumps. Scroll damping, intro swing, hero drift, sway and drag inertia are all off, and explore camera moves are immediate. The copy still fades with scroll but without the 28px lift; hero copy fades in over 0.6s without rise or blur; the cue does not move; the canvas fades in over 0.4s; the top-of-page jump is instant.

## Do's and Don'ts

### Do:
- **Do** keep the page `#000` and the globe full-bleed behind everything; the inline head background exists so there is never a white flash.
- **Do** set headlines in Geist at weight 650 with negative tracking (-0.038em display, -0.032em headline) and ledes in Dim (#a1a1a6) with Ink `strong`.
- **Do** colour only data: yellow (#ffd60a), orange (#ff9f0a), red (#ff453a) for interference level, warm white (#fff3df) for aircraft, teal (#64d2ff) for simulated ships.
- **Do** label every simulated thing as simulated, and keep the source line (adsb.lol, ODbL; Natural Earth) wherever its data is drawn.
- **Do** draw no-data as hatched grey and checked cells as faint blue, and keep coverage on by default.
- **Do** make every pressable thing a pill (980px) and every divider a 0.12-white hairline.
- **Do** use the house curve `cubic-bezier(0.16, 1, 0.3, 1)` and exponential damping for scene motion; tie copy fades to the real scroll position.
- **Do** give reduced-motion visitors cuts with the 420ms dip, never flights.

### Don't:
- **Don't** hijack scroll; the page scrolls natively and the scene follows.
- **Don't** use teal for real-day data, or blue for anything but links, focus, the atmosphere and the primary pill.
- **Don't** add gradient text, glass (backdrop blur), cards in the story, or cast shadows other than the info panel's.
- **Don't** bake place names into the globe texture, or let a label be clipped by the screen edge or overlap another.
- **Don't** leave anything animating forever: the cue nudges twice, and the hero drift and sway stop once the story moves.
- **Don't** let a fully faded chapter stay interactive; hidden copy is `visibility: hidden`.
