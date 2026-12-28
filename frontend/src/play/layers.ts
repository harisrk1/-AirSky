import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, Group, Mesh, NormalBlending, Points, ShaderMaterial, Vector3,
} from 'three'
import { destination, latLonToVec3 } from '../globe/geo'
import type { PlayTrack } from './game'

/**
 * The game's own things on the globe: flight paths drawn in as the round plays (flat ribbons a few
 * pixels wide, lying on the planet), the field of aircraft for a zone round, and the hexagonal
 * interference cells shown when it is answered.
 */

const R_PATH = 1.0016
const R_DOT = 1.0018
const R_CELL = 1.0009
/** reports further apart than this are not joined: the aircraft was out of coverage */
const GAP_S = 180

// ------------------------------------------------------------------------------------------- paths
const pathVertex = /* glsl */ `
  attribute float aTime;
  attribute float aSide;
  varying float vTime;
  varying float vSide;
  void main() {
    vTime = aTime;
    vSide = aSide;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const pathFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uNow;
  varying float vTime;
  varying float vSide;
  void main() {
    if (vTime > uNow) discard;
    float edge = 1.0 - smoothstep(0.45, 1.0, abs(vSide));
    // the last few minutes burn brighter, like a contrail
    float fresh = exp(-(uNow - vTime) / 210.0);
    float a = uAlpha * edge * (0.5 + 0.5 * fresh);
    gl_FragColor = vec4(uColor * a, a);
  }
`

export class Path {
  readonly mesh: Mesh
  private readonly mat: ShaderMaterial

  constructor(tr: PlayTrack, width: number) {
    const pos: number[] = []
    const time: number[] = []
    const side: number[] = []
    const index: number[] = []
    const P: Vector3[] = []
    const T: number[] = []
    const breakAfter: boolean[] = []
    const p = tr.p
    for (let k = 0; k < p.length; k++) {
      const a = p[k]
      if (k > 0) {
        const b = p[k - 1]
        const gap = a[0] - b[0] > GAP_S
        breakAfter[P.length - 1] = gap
        if (!gap) {
          // long steps (a spoofed leap) follow the curve of the Earth
          const va = latLonToVec3(b[1], b[2], 1)
          const vb = latLonToVec3(a[1], a[2], 1)
          const n = Math.min(64, Math.floor(va.angleTo(vb) / 0.002))
          for (let i = 1; i < n; i++) {
            const f = i / n
            P.push(va.clone().lerp(vb, f).normalize().multiplyScalar(R_PATH))
            T.push(b[0] + (a[0] - b[0]) * f)
            breakAfter.push(false)
          }
        }
      }
      P.push(latLonToVec3(a[1], a[2], R_PATH))
      T.push(a[0])
      breakAfter.push(false)
    }
    const d = new Vector3()
    const s = new Vector3()
    for (let i = 0; i < P.length; i++) {
      const prev = i > 0 && !breakAfter[i - 1] ? P[i - 1] : P[i]
      const next = i < P.length - 1 && !breakAfter[i] ? P[i + 1] : P[i]
      d.subVectors(next, prev)
      if (d.lengthSq() < 1e-14) d.set(0, 1, 0)
      s.crossVectors(P[i], d).normalize().multiplyScalar(width / 2)
      pos.push(P[i].x + s.x, P[i].y + s.y, P[i].z + s.z, P[i].x - s.x, P[i].y - s.y, P[i].z - s.z)
      time.push(T[i], T[i])
      side.push(1, -1)
      if (i < P.length - 1 && !breakAfter[i]) {
        const o = i * 2
        index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2)
      }
    }
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    geo.setAttribute('aTime', new BufferAttribute(new Float32Array(time), 1))
    geo.setAttribute('aSide', new BufferAttribute(new Float32Array(side), 1))
    geo.setIndex(index)
    this.mat = new ShaderMaterial({
      vertexShader: pathVertex,
      fragmentShader: pathFragment,
      uniforms: { uColor: { value: new Color('#fff3df') }, uAlpha: { value: 1 }, uNow: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    this.mesh = new Mesh(geo, this.mat)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 3
  }

  set(now: number, alpha: number, color: Color) {
    this.mat.uniforms.uNow.value = now
    this.mat.uniforms.uAlpha.value = alpha
    ;(this.mat.uniforms.uColor.value as Color).copy(color)
    this.mesh.visible = alpha > 0.001
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mat.dispose()
  }
}

// -------------------------------------------------------------------------------------------- dots
const dotVertex = /* glsl */ `
  attribute vec3 aColor;
  attribute float aDelay;
  uniform float uPixelRatio;
  uniform float uSize;
  uniform float uShow;
  varying vec3 vColor;
  varying float vA;
  void main() {
    vColor = aColor;
    vA = clamp((uShow - aDelay) * 4.0, 0.0, 1.0);
    gl_PointSize = uSize * uPixelRatio * (0.6 + 0.4 * vA);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const dotFragment = /* glsl */ `
  uniform float uAlpha;
  varying vec3 vColor;
  varying float vA;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float core = 1.0 - smoothstep(0.45, 0.75, r);
    float halo = (1.0 - smoothstep(0.4, 1.0, r)) * 0.35;
    float a = (core + halo) * vA * uAlpha;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vColor * a, a);
  }
`

export const NORMAL = new Color('#fff3df')
export const DEGRADED = new Color('#ff9f0a')

export class Field {
  readonly points: Points
  private readonly mat: ShaderMaterial

  /** aircraft as [lat, lon, degraded 0/1]; they appear one after another from the middle of `from` outwards */
  constructor(aircraft: number[][], from: [number, number], pixelRatio: number) {
    const n = aircraft.length
    const pos = new Float32Array(n * 3)
    const col = new Float32Array(n * 3)
    const delay = new Float32Array(n)
    const v = new Vector3()
    let far = 1e-6
    const dist = aircraft.map((a) => Math.hypot(a[0] - from[0], (a[1] - from[1]) * 0.9))
    for (const x of dist) far = Math.max(far, x)
    aircraft.forEach((a, i) => {
      latLonToVec3(a[0], a[1], R_DOT, v)
      pos.set([v.x, v.y, v.z], i * 3)
      const c = a[2] ? DEGRADED : NORMAL
      col.set([c.r, c.g, c.b], i * 3)
      delay[i] = (dist[i] / far) * 0.7
    })
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(pos, 3))
    geo.setAttribute('aColor', new BufferAttribute(col, 3))
    geo.setAttribute('aDelay', new BufferAttribute(delay, 1))
    this.mat = new ShaderMaterial({
      vertexShader: dotVertex,
      fragmentShader: dotFragment,
      uniforms: { uPixelRatio: { value: pixelRatio }, uSize: { value: 9 }, uShow: { value: 0 }, uAlpha: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    this.points = new Points(geo, this.mat)
    this.points.frustumCulled = false
    this.points.renderOrder = 4
  }

  /** `show` runs 0 → 1.7 as the dots come in; `alpha` fades the whole field */
  set(show: number, alpha: number) {
    this.mat.uniforms.uShow.value = show
    this.mat.uniforms.uAlpha.value = alpha
    this.points.visible = alpha > 0.001
  }

  dispose() {
    this.points.geometry.dispose()
    this.mat.dispose()
  }
}

// ------------------------------------------------------------------------------------------- cells
const cellVertex = /* glsl */ `
  attribute vec3 aColor;
  attribute float aMine;
  attribute float aEdge;
  varying vec3 vColor;
  varying float vMine;
  varying float vEdge;
  void main() {
    vColor = aColor;
    vMine = aMine;
    vEdge = aEdge;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const cellFragment = /* glsl */ `
  uniform float uAlpha;
  varying vec3 vColor;
  varying float vMine;
  varying float vEdge;
  void main() {
    // brighter towards the rim, so neighbouring cells read as separate hexagons
    float rim = smoothstep(0.82, 0.97, vEdge);
    float a = uAlpha * mix(0.18, 0.42, vMine) * (0.55 + 0.9 * rim);
    gl_FragColor = vec4(vColor, a);
  }
`

const LEVEL = [new Color('#ffd60a'), new Color('#ffd60a'), new Color('#ff9f0a'), new Color('#ff453a')]

export class Cells {
  readonly mesh: Mesh
  private readonly mat: ShaderMaterial

  /** cells as [lat, lon, level, bearing to first corner, corner km, part of the answer 0/1] */
  constructor(cells: number[][]) {
    const pos: number[] = []
    const col: number[] = []
    const mine: number[] = []
    const edge: number[] = []
    const v = new Vector3()
    for (const [lat, lon, lvl, brg, ckm, m] of cells) {
      const c = LEVEL[lvl] ?? LEVEL[1]
      const centre = latLonToVec3(lat, lon, R_CELL)
      const ring: Vector3[] = []
      for (let k = 0; k < 6; k++) {
        const [a, b] = destination(lat, lon, brg + k * 60, ckm * 0.94)
        ring.push(latLonToVec3(a, b, R_CELL, v).clone())
      }
      for (let k = 0; k < 6; k++) {
        const a = ring[k]
        const b = ring[(k + 1) % 6]
        // bearings turn clockwise seen from space, so b before a keeps the face towards the camera
        pos.push(centre.x, centre.y, centre.z, b.x, b.y, b.z, a.x, a.y, a.z)
        edge.push(0, 1, 1)
        for (let q = 0; q < 3; q++) {
          col.push(c.r, c.g, c.b)
          mine.push(m)
        }
      }
    }
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    geo.setAttribute('aColor', new BufferAttribute(new Float32Array(col), 3))
    geo.setAttribute('aMine', new BufferAttribute(new Float32Array(mine), 1))
    geo.setAttribute('aEdge', new BufferAttribute(new Float32Array(edge), 1))
    this.mat = new ShaderMaterial({
      vertexShader: cellVertex,
      fragmentShader: cellFragment,
      uniforms: { uAlpha: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
    })
    this.mesh = new Mesh(geo, this.mat)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
  }

  set(alpha: number) {
    this.mat.uniforms.uAlpha.value = alpha
    this.mesh.visible = alpha > 0.001
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mat.dispose()
  }
}

/** A group that owns its children's GPU memory, emptied between rounds. */
export class Stage {
  readonly group = new Group()
  private items: { dispose(): void }[] = []

  add<T extends { dispose(): void }>(item: T, obj: Mesh | Points | Group): T {
    this.items.push(item)
    this.group.add(obj)
    return item
  }

  clear() {
    for (const it of this.items) it.dispose()
    this.items = []
    this.group.clear()
  }
}
