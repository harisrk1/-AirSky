import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Points, ShaderMaterial, Vector3,
} from 'three'
import { type Dataset, type Sample, sampleTrack, type Track, toTu } from '../data'
import { flToUnits, latLonToVec3 } from '../geo'

/**
 * Moving lights with fading trails: aircraft (warm white, amber when their GPS is degraded)
 * and simulated ships (teal, orange when they report a spoofed position).
 */

const vertex = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  uniform float uPixelRatio;
  uniform float uRefDist;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    float d = length(cameraPosition - w.xyz);
    vColor = aColor;
    vAlpha = aAlpha;
    gl_PointSize = aSize * uPixelRatio * clamp(uRefDist / d, 0.85, 1.6);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`
const fragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float core = 1.0 - smoothstep(0.16, 0.42, r);
    float halo = exp(-r * r * 5.0) * 0.55;
    float a = (core + halo) * vAlpha * (1.0 - smoothstep(0.9, 1.0, r));
    gl_FragColor = vec4(vColor * a, a);
  }
`

export interface LightsStyle {
  normal: Color
  flagged: Color
  emergency?: Color
  headSize: number
  trailSize: number
  /** number of trail points behind each head */
  trailCount: number
  /** spacing of trail points, 10-second units */
  trailStep: number
  /** draw at flight altitude */
  altitude: boolean
  maxVisible: number
}

export const AIRCRAFT_STYLE: LightsStyle = {
  normal: new Color('#fff3df'),
  flagged: new Color('#ffd60a'),
  emergency: new Color('#ff453a'),
  headSize: 7,
  trailSize: 3,
  trailCount: 24,
  trailStep: 4,
  altitude: true,
  maxVisible: 900,
}

export const SHIP_STYLE: LightsStyle = {
  normal: new Color('#64d2ff'),
  // a ship stays a ship when its position is spoofed: the orange arc to the false spot tells that part
  flagged: new Color('#b4ecff'),
  headSize: 7.5,
  trailSize: 2.6,
  trailCount: 8,
  trailStep: 18,
  altitude: false,
  maxVisible: 400,
}

export interface Visible {
  track: Track
  pos: Vector3
  flag: number
}

export class LightsLayer {
  readonly points: Points<BufferGeometry, ShaderMaterial>
  /** what is on screen right now, for picking */
  readonly visible: Visible[] = []
  private readonly pos: Float32Array
  private readonly col: Float32Array
  private readonly size: Float32Array
  private readonly alpha: Float32Array
  private readonly first: Float32Array
  private readonly last: Float32Array
  private readonly s: Sample = { lat: 0, lon: 0, alt: 0, flag: 0, alpha: 0 }
  private readonly v = new Vector3()
  private readonly cap: number
  readonly ds: Dataset
  readonly tracks: Track[]
  readonly style: LightsStyle

  constructor(ds: Dataset, tracks: Track[], style: LightsStyle, pixelRatio: number) {
    this.ds = ds
    this.tracks = tracks
    this.style = style
    this.cap = style.maxVisible * (1 + style.trailCount)
    this.pos = new Float32Array(this.cap * 3)
    this.col = new Float32Array(this.cap * 3)
    this.size = new Float32Array(this.cap)
    this.alpha = new Float32Array(this.cap)
    this.first = new Float32Array(tracks.map((t) => t.t[0]))
    this.last = new Float32Array(tracks.map((t) => t.t[t.t.length - 1]))
    const geo = new BufferGeometry()
    const attr = (a: Float32Array, n: number) => new BufferAttribute(a, n).setUsage(DynamicDrawUsage)
    geo.setAttribute('position', attr(this.pos, 3))
    geo.setAttribute('aColor', attr(this.col, 3))
    geo.setAttribute('aSize', attr(this.size, 1))
    geo.setAttribute('aAlpha', attr(this.alpha, 1))
    geo.setDrawRange(0, 0)
    this.points = new Points(
      geo,
      new ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        uniforms: { uPixelRatio: { value: pixelRatio }, uRefDist: { value: 0.5 } },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    )
    this.points.frustumCulled = false
    this.points.renderOrder = 3
  }

  private put(i: number, lat: number, lon: number, alt: number, c: Color, size: number, a: number) {
    const r = 1.0012 + (this.style.altitude ? flToUnits(alt) : 0)
    latLonToVec3(lat, lon, r, this.v)
    this.pos[i * 3] = this.v.x
    this.pos[i * 3 + 1] = this.v.y
    this.pos[i * 3 + 2] = this.v.z
    this.col[i * 3] = c.r
    this.col[i * 3 + 1] = c.g
    this.col[i * 3 + 2] = c.b
    this.size[i] = size
    this.alpha[i] = a
  }

  /**
   * Draw everything at time `ms`.
   * @param alpha layer opacity
   * @param trailAlpha trail opacity (0 hides trails)
   * @param focus optional set of track ids drawn brighter; others are dimmed by `focusAmt`
   */
  update(ms: number, alpha: number, trailAlpha = 1, focus?: Set<string> | null, focusAmt = 1) {
    const geo = this.points.geometry
    this.visible.length = 0
    if (alpha <= 0.001) {
      geo.setDrawRange(0, 0)
      return
    }
    const t = toTu(this.ds, ms)
    const st = this.style
    let n = 0
    for (let k = 0; k < this.tracks.length; k++) {
      if (t < this.first[k] - 6 || t > this.last[k] + 30) continue
      const tr = this.tracks[k]
      const head = sampleTrack(tr, t, this.s)
      if (!head) continue
      if (n + 1 + st.trailCount > this.cap) break
      const focused = !!focus && focus.has(tr.id)
      const dim = focus && !focused ? 1 - (this.style.altitude ? 0.75 : 0.45) * focusAmt : 1
      const c = tr.emergency && st.emergency ? st.emergency : head.flag ? st.flagged : st.normal
      const hAlpha = head.alpha * alpha * dim
      this.put(n, head.lat, head.lon, head.alt, c, st.headSize * (focused ? 1 + 0.7 * focusAmt : 1), hAlpha)
      this.visible.push({ track: tr, pos: new Vector3(this.pos[n * 3], this.pos[n * 3 + 1], this.pos[n * 3 + 2]), flag: head.flag })
      n++
      if (trailAlpha > 0.01) {
        for (let j = 1; j <= st.trailCount; j++) {
          const s = sampleTrack(tr, t - j * st.trailStep, this.s)
          if (!s) break
          const fade = (1 - j / (st.trailCount + 1)) ** 1.6
          const tc = s.flag ? st.flagged : st.normal
          this.put(n, s.lat, s.lon, s.alt, tc, st.trailSize, s.alpha * fade * 0.75 * alpha * trailAlpha * dim)
          n++
        }
      }
    }
    geo.setDrawRange(0, n)
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha']) {
      const a = geo.getAttribute(name) as BufferAttribute
      a.clearUpdateRanges()
      a.addUpdateRange(0, n * a.itemSize)
      a.needsUpdate = true
    }
  }

  /** How many visible tracks have their flag set (degraded GPS / spoofed position) right now. */
  flaggedCount(): number {
    let c = 0
    for (const v of this.visible) c += v.flag ? 1 : 0
    return c
  }
}
