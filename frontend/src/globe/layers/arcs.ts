import {
  AdditiveBlending, CatmullRomCurve3, Color, Group, Mesh, ShaderMaterial, SphereGeometry, TubeGeometry, Vector3,
} from 'three'
import { haversineKm, latLonToVec3 } from '../geo'

/**
 * A reported position that jumped: a thin arc of light from where the aircraft (or ship) really was
 * to where its spoofed GPS said it was, drawn in by `progress`.
 */

const vertex = /* glsl */ `
  varying float vT;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    vT = uv.x;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`
const fragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uProgress;
  uniform float uAlpha;
  varying float vT;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    if (vT > uProgress) discard;
    vec3 v = normalize(cameraPosition - vW);
    float core = pow(abs(dot(normalize(vN), v)), 0.6);
    float head = smoothstep(uProgress - 0.12, uProgress, vT) * step(uProgress, 0.999);
    float a = (0.55 + 0.45 * core) * uAlpha;
    vec3 col = mix(uColor, vec3(1.0), head * 0.6);
    gl_FragColor = vec4(col * a, a);
  }
`

const dotFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  void main() { gl_FragColor = vec4(uColor * uAlpha, uAlpha); }
`

export class Arc {
  readonly group = new Group()
  private readonly mat: ShaderMaterial
  private readonly ends: Mesh[]
  readonly mid: Vector3

  constructor(from: [number, number], to: [number, number], color: Color, width = 0.0007) {
    const a = latLonToVec3(from[0], from[1], 1)
    const b = latLonToVec3(to[0], to[1], 1)
    const angle = a.angleTo(b)
    const lift = Math.min(0.06, 0.32 * angle + 0.002)
    const pts: Vector3[] = []
    const N = 64
    for (let i = 0; i <= N; i++) {
      const s = i / N
      const p = slerp(a, b, s)
      pts.push(p.multiplyScalar(1.0015 + lift * Math.sin(Math.PI * s)))
    }
    this.mid = pts[N / 2].clone()
    this.mat = new ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { uColor: { value: color }, uProgress: { value: 0 }, uAlpha: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    const tube = new Mesh(new TubeGeometry(new CatmullRomCurve3(pts), 160, width, 8, false), this.mat)
    tube.renderOrder = 4
    this.group.add(tube)
    const dotMat = new ShaderMaterial({
      vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: dotFragment,
      uniforms: { uColor: { value: color }, uAlpha: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    const r = width * 2.6
    this.ends = [pts[0], pts[N]].map((p) => {
      const m = new Mesh(new SphereGeometry(r, 12, 8), dotMat.clone())
      m.position.copy(p)
      m.renderOrder = 4
      this.group.add(m)
      return m
    })
    this.group.visible = false
  }

  set(progress: number, alpha: number) {
    const on = alpha > 0.001 && progress > 0.001
    this.group.visible = on
    if (!on) return
    this.mat.uniforms.uProgress.value = progress
    this.mat.uniforms.uAlpha.value = alpha
    ;(this.ends[0].material as ShaderMaterial).uniforms.uAlpha.value = alpha
    ;(this.ends[1].material as ShaderMaterial).uniforms.uAlpha.value = alpha * Math.max(0, (progress - 0.94) / 0.06)
  }
}

function slerp(a: Vector3, b: Vector3, t: number): Vector3 {
  const omega = a.angleTo(b)
  if (omega < 1e-6) return a.clone()
  const s = Math.sin(omega)
  return a.clone().multiplyScalar(Math.sin((1 - t) * omega) / s).addScaledVector(b, Math.sin(t * omega) / s)
}

export const arcKm = (from: [number, number], to: [number, number]) => haversineKm(from[0], from[1], to[0], to[1])
