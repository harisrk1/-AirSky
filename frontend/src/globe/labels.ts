import { type PerspectiveCamera, Vector3 } from 'three'
import { latLonToVec3, smoothstep } from './geo'

/** Place names drawn as crisp HTML text that follows the globe. */

type Kind = 'country' | 'sea' | 'city'

const PLACES: [string, number, number, Kind][] = [
  ['Pakistan', 29.6, 69.2, 'country'],
  ['Iran', 32.2, 54.6, 'country'],
  ['Afghanistan', 33.9, 65.8, 'country'],
  ['Oman', 20.6, 56.4, 'country'],
  ['UAE', 23.4, 54.1, 'country'],
  ['Saudi Arabia', 23.6, 45.6, 'country'],
  ['India', 22.6, 77.2, 'country'],
  ['Yemen', 15.8, 47.6, 'country'],
  ['Arabian Sea', 15.2, 63.6, 'sea'],
  ['Gulf of Oman', 24.15, 58.9, 'sea'],
  ['Persian Gulf', 27.1, 51.4, 'sea'],
  ['Karachi', 24.86, 67.01, 'city'],
  ['Gwadar', 25.12, 62.33, 'city'],
  ['Chabahar', 25.29, 60.64, 'city'],
  ['Muscat', 23.59, 58.41, 'city'],
  ['Dubai', 25.2, 55.27, 'city'],
  ['Sohar', 24.35, 56.71, 'city'],
  ['Mumbai', 19.08, 72.88, 'city'],
]

interface Label {
  el: HTMLElement
  pos: Vector3
  kind: Kind
  shown: number
  /** rough on-screen size, for keeping labels from piling on top of each other */
  w: number
  h: number
}

const RANK: Record<Kind, number> = { sea: 0, country: 1, city: 2 }

/** Screen zones the labels stay out of: weights for halves of the screen, and the words' own box. */
export interface Avoid {
  left: number
  right: number
  top: number
  bottom: number
  box?: Box
  /** more screen boxes to keep names out of (the game's score line, say) */
  more?: Box[]
}
type Box = { x0: number; y0: number; x1: number; y1: number; a: number }

export class Labels {
  private readonly items: Label[] = []
  private readonly p = new Vector3()
  private readonly toCam = new Vector3()

  constructor(container: HTMLElement) {
    for (const [name, lat, lon, kind] of PLACES) {
      const el = document.createElement('div')
      el.className = `place place--${kind}`
      el.textContent = name
      el.setAttribute('aria-hidden', 'true')
      container.appendChild(el)
      const w = kind === 'country' ? name.length * 9 + 8 : name.length * 6.6 + 10
      this.items.push({ el, pos: latLonToVec3(lat, lon, 1.002), kind, shown: -1, w, h: 16 })
    }
    this.items.sort((a, b) => RANK[a.kind] - RANK[b.kind])
  }

  private readonly placed: { x: number; y: number; w: number; h: number }[] = []

  /**
   * `alpha` is the layer's opacity; `dist` the camera's distance from the ground; `avoid` keeps
   * labels out from under the story copy (weights for the left half, the right half, the top half).
   */
  update(cam: PerspectiveCamera, w: number, h: number, alpha: number, dist: number, avoid: Avoid = { left: 0, right: 0, top: 0, bottom: 0 }) {
    const country = alpha * smoothstep(3.2, 2.2, dist) * smoothstep(0.08, 0.2, dist)
    const sea = alpha * smoothstep(2.6, 1.6, dist) * smoothstep(0.06, 0.14, dist)
    const city = alpha * smoothstep(1.1, 0.6, dist)
    this.placed.length = 0
    for (const it of this.items) {
      const base = it.kind === 'country' ? country : it.kind === 'sea' ? sea : city
      let a = 0
      if (base > 0.01) {
        this.toCam.copy(cam.position).sub(it.pos).normalize()
        const facing = this.toCam.dot(this.p.copy(it.pos).normalize())
        a = base * smoothstep(0.12, 0.4, facing)
      }
      if (a > 0.01) {
        this.p.copy(it.pos).project(cam)
        const x = (this.p.x * 0.5 + 0.5) * w
        const y = (-this.p.y * 0.5 + 0.5) * h
        // the label's own box: cities hang to the right of their dot, the rest are centred
        const x0 = it.kind === 'city' ? x - 6 : x - it.w / 2
        const x1 = it.kind === 'city' ? x + 7 + it.w : x0 + it.w
        // keep the whole box off the side the words are on
        a *= 1 - avoid.left * (1 - smoothstep(w * 0.47, w * 0.53, x0))
        a *= 1 - avoid.right * (1 - smoothstep(w * 0.5, w * 0.44, x1))
        a *= 1 - avoid.top * (1 - smoothstep(h * 0.44, h * 0.54, y))
        // never under the words themselves, wherever they are
        for (const bx of avoid.more ? [avoid.box, ...avoid.more] : [avoid.box]) {
          if (!bx || bx.a <= 0.01) continue
          const away = Math.max(bx.x0 - x1, x0 - bx.x1, bx.y0 - (y + it.h / 2), y - it.h / 2 - bx.y1)
          a *= 1 - bx.a * (1 - smoothstep(4, 20, away))
        }
        // and clear of the time readout along the bottom edge
        a *= 1 - avoid.bottom * smoothstep(h - 84, h - 60, y)
        // a label that would sit on one already placed waits its turn
        const cx = (x0 + x1) / 2
        if (a > 0.05 && this.placed.some((p) => Math.abs(p.x - cx) < (p.w + it.w) / 2 && Math.abs(p.y - y) < (p.h + it.h) / 2)) a = 0
        // never a name cut off by the edge of the screen
        if (x0 < 6 || x1 > w - 6 || y < 12 || y > h - 12) a = 0
        else it.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
        if (a > 0.05) this.placed.push({ x: cx, y, w: it.w, h: it.h })
      }
      const q = Math.round(a * 100) / 100
      if (q !== it.shown) {
        it.el.style.opacity = String(q)
        it.el.style.visibility = q > 0 ? 'visible' : 'hidden'
        it.shown = q
      }
    }
  }
}
