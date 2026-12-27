import {
  AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, CanvasTexture, Color, Group, LinearFilter,
  LineBasicMaterial, LineSegments, Mesh, Points, ShaderMaterial, SphereGeometry, type Texture,
} from 'three'
import { latLonToVec3 } from './geo'

/**
 * The planet: a night-side ocean, land as a field of dots whose spacing follows the zoom
 * (so it never shimmers), hairline coasts, a thin atmosphere, and a few stars.
 */

/** Land from scripts/build_globe_land.py: polygons → rings → flat [lon*100, lat*100, ...]. */
export interface LandData {
  p: number[][][]
}

/** Equirectangular land mask: red = land. Row 0 is latitude +90. */
export function landTexture(g: LandData, width = 2048): Texture {
  const c = document.createElement('canvas')
  c.width = width
  c.height = width / 2
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.fillStyle = '#f00'
  const sx = c.width / 360
  const sy = c.height / 180
  for (const poly of g.p) {
    ctx.beginPath()
    for (const ring of poly) {
      for (let i = 0; i < ring.length; i += 2) {
        const x = (ring[i] / 100 + 180) * sx
        const y = (90 - ring[i + 1] / 100) * sy
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
    }
    ctx.fill('evenodd')
  }
  const tex = new CanvasTexture(c)
  tex.flipY = false
  tex.minFilter = LinearFilter
  tex.magFilter = LinearFilter
  tex.generateMipmaps = false
  return tex
}

const surfaceVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormalW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

const surfaceFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D uLand;
  uniform vec3 uCam;
  uniform vec3 uOcean;
  uniform vec3 uDot;
  uniform vec3 uDotRegion;
  uniform vec3 uRim;
  uniform float uPixelRatio;
  uniform float uRegion;
  varying vec3 vWorld;
  varying vec3 vNormalW;

  const float PI = 3.14159265;

  float landAt(float lat, float lon) {
    return texture2D(uLand, vec2((lon + 180.0) / 360.0, (90.0 - lat) / 180.0)).r;
  }

  // One staggered grid of dots, spacing sp degrees; r is the dot radius as a share of the spacing.
  float dots(float sp, float lat, float lon, float aa) {
    float row = floor(lat / sp + 0.5);
    float rlat = row * sp;
    float lonSp = sp / max(cos(radians(rlat)), 0.25);
    float off = mod(row, 2.0) * 0.5 * lonSp;
    float col = floor((lon - off) / lonSp + 0.5);
    float rlon = col * lonSp + off;
    vec2 d = vec2((lon - rlon) * cos(radians(lat)), lat - rlat) / sp;
    float land = step(0.5, landAt(rlat, rlon));
    float r = length(d);
    return land * (1.0 - smoothstep(0.22 - aa, 0.22 + aa, r));
  }

  void main() {
    vec3 n = normalize(vNormalW);
    vec3 p = normalize(vWorld);
    float lat = degrees(asin(clamp(p.y, -1.0, 1.0)));
    float lon = degrees(atan(p.z, -p.x)) - 180.0;
    if (lon < -180.0) lon += 360.0;

    // pixels per degree of latitude here, to pick a dot spacing that stays >= 5.5 px apart
    float pxDeg = 1.0 / max(fwidth(lat), 1e-5);
    float base = 0.03;
    float k = max(0.0, log2((5.5 * uPixelRatio) / (base * pxDeg)));
    float k0 = floor(k);
    float f = smoothstep(0.15, 0.85, fract(k));
    float s0 = base * exp2(k0);
    float s1 = s0 * 2.0;
    float m = mix(dots(s0, lat, lon, 1.2 / (s0 * pxDeg)), dots(s1, lat, lon, 1.2 / (s1 * pxDeg)), f);

    // the AIRSKY region (lat 5..40, lon 45..80) is a touch brighter
    float inLat = smoothstep(3.0, 6.0, lat) * (1.0 - smoothstep(39.0, 42.0, lat));
    float inLon = smoothstep(43.0, 46.0, lon) * (1.0 - smoothstep(79.0, 82.0, lon));
    float region = inLat * inLon * uRegion;
    vec3 dotCol = mix(uDot, uDotRegion, region);

    vec3 v = normalize(uCam - vWorld);
    float facing = clamp(dot(n, v), 0.0, 1.0);
    float rim = pow(1.0 - facing, 6.0);
    // a faint cool light from the upper left gives the sphere its form
    float light = 0.55 + 0.45 * clamp(dot(n, normalize(vec3(-0.5, 0.7, 0.6))), 0.0, 1.0);

    vec3 col = uOcean * light;
    col = mix(col, dotCol * (0.65 + 0.35 * light), m * (0.35 + 0.65 * facing));
    col += uRim * rim * 0.9;
    gl_FragColor = vec4(col, 1.0);
  }
`

const atmosphereVertex = /* glsl */ `
  varying vec3 vNormalV;
  varying vec3 vPosV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vPosV = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`
const atmosphereFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec3 vNormalV;
  varying vec3 vPosV;
  void main() {
    vec3 v = normalize(-vPosV);
    float d = dot(normalize(vNormalV), v);
    // back faces of a shell at r = 1.09: d is about -0.4 at the planet's limb and 0 at the shell's edge,
    // so the haze is brightest hugging the planet and fades out into space
    float glow = pow(clamp(-d / 0.4, 0.0, 1.0), 3.2);
    gl_FragColor = vec4(uColor * glow * uStrength, glow * uStrength);
  }
`

export const PALETTE = {
  ocean: new Color('#03060c'),
  dot: new Color('#3f4a5c'),
  dotRegion: new Color('#7d8aa0'),
  rim: new Color('#1f4f9e'),
  coast: new Color('#5d6b82'),
  atmosphere: new Color('#2f6fe0'),
}

export class Earth {
  readonly group = new Group()
  readonly surface: Mesh<SphereGeometry, ShaderMaterial>
  private coast?: LineSegments
  private readonly atmosphere: Mesh<SphereGeometry, ShaderMaterial>
  private readonly stars: Points

  constructor(pixelRatio: number) {
    const mat = new ShaderMaterial({
      vertexShader: surfaceVertex,
      fragmentShader: surfaceFragment,
      uniforms: {
        uLand: { value: null },
        uCam: { value: latLonToVec3(0, 0, 3) },
        uOcean: { value: PALETTE.ocean },
        uDot: { value: PALETTE.dot },
        uDotRegion: { value: PALETTE.dotRegion },
        uRim: { value: PALETTE.rim },
        uPixelRatio: { value: pixelRatio },
        uRegion: { value: 1 },
      },
    })
    this.surface = new Mesh(new SphereGeometry(1, 192, 128), mat)
    this.surface.renderOrder = 0
    this.group.add(this.surface)

    this.atmosphere = new Mesh(
      new SphereGeometry(1.09, 128, 96),
      new ShaderMaterial({
        vertexShader: atmosphereVertex,
        fragmentShader: atmosphereFragment,
        uniforms: { uColor: { value: PALETTE.atmosphere }, uStrength: { value: 0.75 } },
        side: BackSide,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    )
    this.group.add(this.atmosphere)

    this.stars = stars(1400)
    this.group.add(this.stars)
  }

  setLand(g: LandData, width: number) {
    this.surface.material.uniforms.uLand.value = landTexture(g, width)
    this.coast = coastlines(g)
    this.group.add(this.coast)
  }

  update(camPos: { x: number; y: number; z: number }, coastAlpha = 1) {
    this.surface.material.uniforms.uCam.value.set(camPos.x, camPos.y, camPos.z)
    if (this.coast) (this.coast.material as LineBasicMaterial).opacity = 0.32 * coastAlpha
  }
}

function coastlines(g: LandData): LineSegments {
  const pts: number[] = []
  const v = latLonToVec3(0, 0)
  const w = latLonToVec3(0, 0)
  for (const poly of g.p) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 2; i += 2) {
        latLonToVec3(ring[i + 1] / 100, ring[i] / 100, 1.0005, v)
        latLonToVec3(ring[i + 3] / 100, ring[i + 2] / 100, 1.0005, w)
        pts.push(v.x, v.y, v.z, w.x, w.y, w.z)
      }
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pts), 3))
  return new LineSegments(geo, new LineBasicMaterial({ color: PALETTE.coast, transparent: true, opacity: 0.32, depthWrite: false }))
}

function stars(count: number): Points {
  // A fixed pseudo-random sky so every visit (and every screenshot) is the same
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const pos = new Float32Array(count * 3)
  const mag = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const u = rnd() * 2 - 1
    const t = rnd() * Math.PI * 2
    const r = 60 + rnd() * 30
    const s = Math.sqrt(1 - u * u)
    pos.set([r * s * Math.cos(t), r * u, r * s * Math.sin(t)], i * 3)
    mag[i] = rnd() ** 3
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(pos, 3))
  geo.setAttribute('aMag', new BufferAttribute(mag, 1))
  return new Points(
    geo,
    new ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute float aMag;
        varying float vMag;
        uniform float uPixelRatio;
        void main() {
          vMag = aMag;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = (0.8 + aMag * 1.8) * uPixelRatio;
        }`,
      fragmentShader: /* glsl */ `
        varying float vMag;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, r) * (0.18 + vMag * 0.55);
          gl_FragColor = vec4(vec3(0.82, 0.87, 1.0) * a, a);
        }`,
      uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  )
}
