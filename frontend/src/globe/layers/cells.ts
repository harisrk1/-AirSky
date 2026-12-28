import {
  AdditiveBlending, BufferAttribute, CircleGeometry, Color, CylinderGeometry, DynamicDrawUsage,
  InstancedBufferAttribute, InstancedMesh, Matrix4, NormalBlending, ShaderMaterial, Vector2, Vector3, Vector4, type Camera,
} from 'three'
import { type CellGeo, type Dataset, toFrame } from '../data'
import { DEG, frameAt, kmToUnits, latLonToVec3 } from '../geo'

/**
 * H3 map cells on the globe.
 *  - Columns: interference rising out of the ground (height = aircraft affected, colour = level).
 *  - Tiles: what AIRSKY could and could not see (faint = checked and clean, hatched = no data).
 */

export const LEVEL_COLORS = [new Color('#ffd60a'), new Color('#ff9f0a'), new Color('#ff453a')]

function cellMatrix(c: CellGeo, radiusScale: number, lift: number, out: Matrix4): Matrix4 {
  const { up, east, north } = frameAt(c.lat, c.lon)
  const x = east.clone().negate()
  const r = kmToUnits(c.km) * radiusScale
  const b = -c.bearing * DEG
  // rotate the local x/z axes about up so the first corner points along the cell's real corner bearing
  const cx = x.clone().multiplyScalar(Math.cos(b)).addScaledVector(north, -Math.sin(b))
  const cz = x.clone().multiplyScalar(Math.sin(b)).addScaledVector(north, Math.cos(b))
  const p = latLonToVec3(c.lat, c.lon, 1 + lift)
  out.makeBasis(cx.multiplyScalar(r), up, cz.multiplyScalar(r))
  out.setPosition(p)
  return out
}

const columnVertex = /* glsl */ `
  attribute float aHeight;
  attribute float aLevel;
  attribute float aAlpha;
  varying float vY;
  varying float vLevel;
  varying float vAlpha;
  varying float vCap;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    vec3 p = position;
    p.y *= aHeight;
    vY = position.y;
    vCap = step(0.5, normal.y);
    vLevel = aLevel;
    vAlpha = aAlpha;
    mat4 m = modelMatrix * instanceMatrix;
    vec4 w = m * vec4(p, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(m) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`
const columnFragment = /* glsl */ `
  uniform vec3 uC1;
  uniform vec3 uC2;
  uniform vec3 uC3;
  uniform float uGlobal;
  varying float vY;
  varying float vLevel;
  varying float vAlpha;
  varying float vCap;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    vec3 col = mix(uC1, uC2, clamp(vLevel - 1.0, 0.0, 1.0));
    col = mix(col, uC3, clamp(vLevel - 2.0, 0.0, 1.0));
    vec3 v = normalize(cameraPosition - vW);
    // (pow of a negative number is NaN, which blends as black: clamp every base)
    float edge = pow(clamp(1.0 - abs(dot(normalize(vN), v)), 0.0, 1.0), 1.2);
    float up = clamp(1.0 - vY, 0.0, 1.0);
    // a beam of light: dense at the ground, thinning to nothing at the top, brighter at its edges
    float fall = pow(up, 1.7);
    float body = fall * (0.22 + 0.95 * edge);
    float a = mix(body, 0.1 * up, vCap) * vAlpha * uGlobal;
    col = mix(col, vec3(1.0, 0.96, 0.88), (1.0 - vCap) * pow(up, 10.0) * 0.55);
    gl_FragColor = vec4(col * a, a);
  }
`

const glowFragment = /* glsl */ `
  uniform vec3 uC1;
  uniform vec3 uC2;
  uniform vec3 uC3;
  uniform float uGlobal;
  varying float vLevel;
  varying float vAlpha;
  varying float vR;
  void main() {
    vec3 col = mix(uC1, uC2, clamp(vLevel - 1.0, 0.0, 1.0));
    col = mix(col, uC3, clamp(vLevel - 2.0, 0.0, 1.0));
    float a = pow(1.0 - clamp(vR, 0.0, 1.0), 2.6) * 0.7 * vAlpha * uGlobal;
    gl_FragColor = vec4(col * a, a);
  }
`
const glowVertex = /* glsl */ `
  attribute float aLevel;
  attribute float aAlpha;
  attribute float aR;
  varying float vLevel;
  varying float vAlpha;
  varying float vR;
  void main() {
    vLevel = aLevel;
    vAlpha = aAlpha;
    vR = aR;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }
`

function hexDisc(): CircleGeometry {
  const g = new CircleGeometry(1, 6)
  g.rotateX(-Math.PI / 2)
  // CircleGeometry starts its first corner on +x; turn it to +z (north before the bearing turn)
  g.rotateY(Math.PI / 2)
  const n = g.getAttribute('position').count
  const r = new Float32Array(n)
  for (let i = 1; i < n; i++) r[i] = 1
  g.setAttribute('aR', new BufferAttribute(r, 1))
  return g
}

export interface ColumnPick {
  cell: number
  level: number
  degraded: number
  total: number
  lat: number
  lon: number
}

export class Columns {
  readonly mesh: InstancedMesh<CylinderGeometry, ShaderMaterial>
  readonly glow: InstancedMesh<CircleGeometry, ShaderMaterial>
  /** dataset cell index of each instance */
  readonly cells: number[] = []
  private readonly slot = new Map<number, number>()
  /** per instance per frame: degraded aircraft, total aircraft, level (0 = none) */
  private readonly deg: Float32Array
  private readonly tot: Float32Array
  private readonly lvl: Float32Array
  private readonly aHeight: InstancedBufferAttribute
  private readonly aLevel: InstancedBufferAttribute
  private readonly aAlpha: InstancedBufferAttribute
  private readonly gLevel: InstancedBufferAttribute
  private readonly gAlpha: InstancedBufferAttribute
  private readonly frames: number
  private readonly p = new Vector3()
  heightScale = 1
  readonly ds: Dataset
  /** the night summed up: frames each cell was flagged, its worst level, and the incident it anchors (minutes, 0 = none) */
  private readonly flagged: Float32Array
  private readonly worst: Float32Array
  private readonly anchor: Float32Array

  constructor(ds: Dataset) {
    this.ds = ds
    const f = ds.file
    for (const fr of f.jam) {
      for (let j = 0; j < fr.i.length; j += 4) {
        const c = fr.i[j]
        if (!this.slot.has(c)) {
          this.slot.set(c, this.cells.length)
          this.cells.push(c)
        }
      }
    }
    const n = Math.max(1, this.cells.length)
    this.frames = f.n
    this.deg = new Float32Array(n * f.n)
    this.tot = new Float32Array(n * f.n)
    this.lvl = new Float32Array(n * f.n)
    f.jam.forEach((fr, k) => {
      for (let j = 0; j < fr.i.length; j += 4) {
        const s = this.slot.get(fr.i[j])!
        this.tot[s * f.n + k] = fr.i[j + 1]
        this.deg[s * f.n + k] = fr.i[j + 2]
        this.lvl[s * f.n + k] = fr.i[j + 3]
      }
    })

    this.flagged = new Float32Array(n)
    this.worst = new Float32Array(n)
    this.anchor = new Float32Array(n)
    for (let i = 0; i < this.cells.length; i++) {
      for (let k = 0; k < f.n; k++) {
        const lv = this.lvl[i * f.n + k]
        if (lv > 0) this.flagged[i]++
        this.worst[i] = Math.max(this.worst[i], lv)
      }
    }
    // each jamming incident stands on the flagged cell nearest its centre
    for (const inc of f.incidents) {
      if (inc.type !== 'jamming') continue
      let best = -1
      let bestD = Infinity
      this.cells.forEach((c, i) => {
        const g = ds.cells[c]
        const d = (g.lat - inc.lat) ** 2 + ((g.lon - inc.lon) * Math.cos((inc.lat * Math.PI) / 180)) ** 2
        if (d < bestD) {
          bestD = d
          best = i
        }
      })
      if (best >= 0) this.anchor[best] = Math.max(this.anchor[best], (inc.end - inc.start) / 60_000)
    }

    const geo = new CylinderGeometry(1, 1, 1, 6, 1, false)
    geo.translate(0, 0.5, 0)
    const uniforms = {
      uC1: { value: LEVEL_COLORS[0] }, uC2: { value: LEVEL_COLORS[1] }, uC3: { value: LEVEL_COLORS[2] },
      uGlobal: { value: 1 },
    }
    this.mesh = new InstancedMesh(
      geo,
      new ShaderMaterial({
        vertexShader: columnVertex, fragmentShader: columnFragment, uniforms,
        transparent: true, depthWrite: false, blending: AdditiveBlending,
      }),
      n,
    )
    this.glow = new InstancedMesh(
      hexDisc(),
      new ShaderMaterial({
        vertexShader: glowVertex, fragmentShader: glowFragment, uniforms,
        transparent: true, depthWrite: false, blending: AdditiveBlending,
      }),
      n,
    )
    const m = new Matrix4()
    this.cells.forEach((c, i) => {
      this.mesh.setMatrixAt(i, cellMatrix(ds.cells[c], 0.74, 0.0008, m))
      this.glow.setMatrixAt(i, cellMatrix(ds.cells[c], 2.4, 0.0006, m))
    })
    const inst = (len: number) => new InstancedBufferAttribute(new Float32Array(len), 1).setUsage(DynamicDrawUsage)
    this.aHeight = inst(n)
    this.aLevel = inst(n)
    this.aAlpha = inst(n)
    this.gLevel = inst(n)
    this.gAlpha = inst(n)
    geo.setAttribute('aHeight', this.aHeight)
    geo.setAttribute('aLevel', this.aLevel)
    geo.setAttribute('aAlpha', this.aAlpha)
    this.glow.geometry.setAttribute('aLevel', this.gLevel)
    this.glow.geometry.setAttribute('aAlpha', this.gAlpha)
    for (const o of [this.mesh, this.glow]) {
      o.frustumCulled = false
      o.count = this.cells.length
    }
    this.mesh.renderOrder = 2
    this.glow.renderOrder = 1
  }

  private value(arr: Float32Array, i: number, f: number): number {
    const k0 = Math.max(0, Math.min(this.frames - 1, Math.floor(f)))
    const k1 = Math.min(this.frames - 1, k0 + 1)
    const t = Math.max(0, Math.min(1, f - k0))
    return arr[i * this.frames + k0] * (1 - t) + arr[i * this.frames + k1] * t
  }

  /**
   * The night summed up. At `t` = 0 every cell that was ever flagged stands as a short marker; as `t`
   * goes to 1 the markers give way and each incident rises alone, its height from how long it lasted.
   */
  summary(t: number, alpha: number) {
    const n = this.cells.length
    const H = this.aHeight.array as Float32Array
    const L = this.aLevel.array as Float32Array
    const A = this.aAlpha.array as Float32Array
    const GL = this.gLevel.array as Float32Array
    const GA = this.gAlpha.array as Float32Array
    const rise = Math.min(1, Math.max(0, (t - 0.25) / 0.75))
    const fade = Math.min(1, t / 0.7)
    for (let i = 0; i < n; i++) {
      const raw = (0.005 + 0.0016 * Math.sqrt(this.flagged[i])) * this.heightScale
      if (this.anchor[i] > 0) {
        const tall = (0.035 + 0.06 * Math.sqrt(this.anchor[i] / 60)) * this.heightScale
        H[i] = raw + (tall - raw) * rise * rise * (3 - 2 * rise)
        L[i] = 1 + (Math.max(1, this.worst[i]) - 1) * rise
        A[i] = alpha
      } else {
        H[i] = raw * (1 - 0.6 * fade)
        L[i] = 1
        A[i] = alpha * 0.75 * (1 - fade)
      }
      GL[i] = L[i]
      GA[i] = A[i]
    }
    for (const a of [this.aHeight, this.aLevel, this.aAlpha, this.gLevel, this.gAlpha]) a.needsUpdate = true
    this.mesh.material.uniforms.uGlobal.value = 1
    // (a fast scroll can arrive here straight from a chapter where this layer was hidden)
    this.mesh.visible = this.glow.visible = alpha > 0.001
  }

  /** Heights and colours at time `ms`; `alpha` fades the whole layer; `focus` brightens some cells. */
  update(ms: number, alpha: number, focus?: Set<number> | null, focusAmt = 1) {
    const f = toFrame(this.ds, ms)
    const n = this.cells.length
    const H = this.aHeight.array as Float32Array
    const L = this.aLevel.array as Float32Array
    const A = this.aAlpha.array as Float32Array
    const GL = this.gLevel.array as Float32Array
    const GA = this.gAlpha.array as Float32Array
    for (let i = 0; i < n; i++) {
      const lv = this.value(this.lvl, i, f)
      const d = this.value(this.deg, i, f)
      const on = Math.min(1, lv)
      const dim = focus && !focus.has(this.cells[i]) ? 1 - 0.7 * focusAmt : 1
      H[i] = (0.012 + 0.016 * Math.sqrt(d)) * this.heightScale * on
      L[i] = Math.max(1, lv)
      A[i] = on * alpha * dim
      GL[i] = L[i]
      GA[i] = A[i]
    }
    for (const a of [this.aHeight, this.aLevel, this.aAlpha, this.gLevel, this.gAlpha]) a.needsUpdate = true
    this.mesh.material.uniforms.uGlobal.value = 1
    this.mesh.visible = this.glow.visible = alpha > 0.001
  }

  /** Total aircraft with degraded GPS inside interference cells at time ms. */
  affected(ms: number): number {
    const f = Math.round(toFrame(this.ds, ms))
    let s = 0
    for (let i = 0; i < this.cells.length; i++) if (this.value(this.lvl, i, f) >= 1) s += this.value(this.deg, i, f)
    return Math.round(s)
  }

  /** Nearest lit column to a screen point (CSS px), or null. */
  pick(x: number, y: number, ms: number, camera: Camera, w: number, h: number, radius = 30): ColumnPick | null {
    const f = Math.round(toFrame(this.ds, ms))
    let best: ColumnPick | null = null
    let bestD = radius
    const camDir = new Vector3()
    for (let i = 0; i < this.cells.length; i++) {
      const lv = this.value(this.lvl, i, f)
      if (lv < 1) continue
      const c = this.ds.cells[this.cells[i]]
      latLonToVec3(c.lat, c.lon, 1, this.p)
      camDir.copy(camera.position).sub(this.p)
      if (camDir.dot(this.p) <= 0) continue // far side of the planet
      this.p.project(camera)
      const sx = (this.p.x * 0.5 + 0.5) * w
      const sy = (-this.p.y * 0.5 + 0.5) * h
      const d = Math.hypot(sx - x, sy - y)
      if (d < bestD) {
        bestD = d
        best = {
          cell: this.cells[i], level: Math.round(lv), lat: c.lat, lon: c.lon,
          degraded: Math.round(this.value(this.deg, i, f)), total: Math.round(this.value(this.tot, i, f)),
        }
      }
    }
    return best
  }
}

// ------------------------------------------------------------------------------------------------ //

const tileVertex = /* glsl */ `
  attribute float aKind;
  attribute float aAlpha;
  attribute float aR;
  varying float vKind;
  varying float vAlpha;
  varying float vR;
  void main() {
    vKind = aKind;
    vAlpha = aAlpha;
    vR = aR;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }
`
const tileFragment = /* glsl */ `
  uniform float uPixelRatio;
  uniform vec2 uSize;
  uniform vec3 uAvoid; // left, right, top: keep the hatching out from behind the words
  uniform vec4 uBox; // and out of the words' own box (x0, y0, x1, y1 in buffer pixels)
  uniform float uBoxA;
  varying float vKind;
  varying float vAlpha;
  varying float vR;
  void main() {
    float edge = smoothstep(0.86, 0.97, vR);
    // no data: diagonal hatching in screen space, like the map; clean: a faint even fill
    float stripe = step(0.55, fract((gl_FragCoord.x + gl_FragCoord.y) / (6.0 * uPixelRatio)));
    float nd = (stripe * 0.72 + edge * 0.5);
    float clean = 0.07 + edge * 0.5;
    float a = mix(clean, nd, vKind) * vAlpha;
    vec2 q = gl_FragCoord.xy / uSize;
    a *= 1.0 - uAvoid.x * (1.0 - smoothstep(0.44, 0.54, q.x));
    a *= 1.0 - uAvoid.y * (1.0 - smoothstep(0.56, 0.46, q.x));
    a *= 1.0 - uAvoid.z * (1.0 - smoothstep(0.56, 0.46, q.y));
    vec2 out2 = max(uBox.xy - gl_FragCoord.xy, gl_FragCoord.xy - uBox.zw);
    float away = max(out2.x, out2.y);
    a *= 1.0 - uBoxA * (1.0 - smoothstep(0.0, 36.0 * uPixelRatio, away));
    vec3 col = mix(vec3(0.62, 0.78, 1.0), vec3(0.62, 0.62, 0.66), vKind);
    gl_FragColor = vec4(col, a);
  }
`

export class Tiles {
  readonly mesh: InstancedMesh<CircleGeometry, ShaderMaterial>
  private readonly aKind: InstancedBufferAttribute
  private readonly aAlpha: InstancedBufferAttribute
  private frame = -1
  private lastAlpha = -1
  readonly ds: Dataset

  constructor(ds: Dataset, pixelRatio: number) {
    this.ds = ds
    const n = ds.cells.length
    const geo = hexDisc()
    this.mesh = new InstancedMesh(
      geo,
      new ShaderMaterial({
        vertexShader: tileVertex, fragmentShader: tileFragment,
        uniforms: { uPixelRatio: { value: pixelRatio }, uSize: { value: new Vector2(1, 1) }, uAvoid: { value: new Vector3() }, uBox: { value: new Vector4() }, uBoxA: { value: 0 } },
        transparent: true, depthWrite: false, blending: NormalBlending,
      }),
      Math.max(1, n),
    )
    const m = new Matrix4()
    ds.cells.forEach((c, i) => this.mesh.setMatrixAt(i, cellMatrix(c, 0.97, 0.0004, m)))
    this.aKind = new InstancedBufferAttribute(new Float32Array(Math.max(1, n)), 1).setUsage(DynamicDrawUsage)
    this.aAlpha = new InstancedBufferAttribute(new Float32Array(Math.max(1, n)), 1).setUsage(DynamicDrawUsage)
    geo.setAttribute('aKind', this.aKind)
    geo.setAttribute('aAlpha', this.aAlpha)
    this.mesh.count = n
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1
  }

  /** Show what was measured at time ms. `clean` and `gaps` are the two layers' opacities. */
  update(ms: number, clean: number, gaps: number) {
    const visible = clean > 0.001 || gaps > 0.001
    this.mesh.visible = visible
    if (!visible) return
    const k = Math.max(0, Math.min(this.ds.file.n - 1, Math.round(toFrame(this.ds, ms))))
    const key = clean * 1000 + gaps
    if (k === this.frame && key === this.lastAlpha) return
    this.frame = k
    this.lastAlpha = key
    const K = this.aKind.array as Float32Array
    const A = this.aAlpha.array as Float32Array
    A.fill(0)
    const fr = this.ds.file.jam[k]
    for (const c of fr.c) {
      K[c] = 0
      A[c] = clean
    }
    for (const c of fr.n) {
      K[c] = 1
      A[c] = gaps
    }
    this.aKind.needsUpdate = true
    this.aAlpha.needsUpdate = true
  }
}
