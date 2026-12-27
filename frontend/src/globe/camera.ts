import { PerspectiveCamera, Vector3 } from 'three'
import { DEG, frameAt, latLonToVec3, lerpAngle } from './geo'

/**
 * A map-style camera rig: look at a point on the globe from `dist` away (globe units, 1 = Earth's
 * radius), tilted `tilt` degrees from straight down, facing `heading` degrees from north.
 * `sx`/`sy` slide the target across the screen (fractions of the viewport) so copy can sit beside it.
 */
export interface Rig {
  lat: number
  lon: number
  dist: number
  tilt: number
  heading: number
  sx: number
  sy: number
}

export const cloneRig = (r: Rig): Rig => ({ ...r })

export function lerpRig(a: Rig, b: Rig, t: number, out: Rig = cloneRig(a)): Rig {
  out.lat = a.lat + (b.lat - a.lat) * t
  out.lon = lerpAngle(a.lon, b.lon, t)
  // zoom in log space so a long fly-in feels even all the way down
  out.dist = Math.exp(Math.log(a.dist) + (Math.log(b.dist) - Math.log(a.dist)) * t)
  out.tilt = a.tilt + (b.tilt - a.tilt) * t
  out.heading = lerpAngle(a.heading, b.heading, t)
  out.sx = a.sx + (b.sx - a.sx) * t
  out.sy = a.sy + (b.sy - a.sy) * t
  return out
}

const tmpUp = new Vector3()
const fwd = new Vector3()

/** Vertical field of view such that the narrower side of the screen always spans `minFov` degrees. */
export function fovFor(aspect: number, minFov = 30): number {
  if (aspect >= 1) return minFov
  return (2 * Math.atan(Math.tan((minFov / 2) * DEG) / aspect)) / DEG
}

export function applyRig(cam: PerspectiveCamera, r: Rig, w: number, h: number) {
  const { up, east, north } = frameAt(r.lat, r.lon)
  const target = latLonToVec3(r.lat, r.lon, 1)
  const hd = r.heading * DEG
  const tl = r.tilt * DEG
  fwd.copy(north).multiplyScalar(Math.cos(hd)).addScaledVector(east, Math.sin(hd))
  cam.position
    .copy(target)
    .addScaledVector(up, r.dist * Math.cos(tl))
    .addScaledVector(fwd, -r.dist * Math.sin(tl))
  tmpUp.copy(fwd).multiplyScalar(Math.cos(tl)).addScaledVector(up, Math.sin(tl))
  cam.up.copy(tmpUp)
  cam.lookAt(target)
  const aspect = w / h
  cam.fov = fovFor(aspect)
  cam.aspect = aspect
  const centre = cam.position.length()
  cam.near = Math.max(0.0005, Math.min(r.dist * 0.2, centre - 1.05))
  cam.far = 200
  cam.setViewOffset(w, h, -r.sx * w, -r.sy * h, w, h)
  cam.updateProjectionMatrix()
}

/** Degrees of latitude per screen pixel near the target, for drag-to-rotate. */
export function degPerPixel(r: Rig, h: number, aspect: number): number {
  const vis = 2 * r.dist * Math.tan((fovFor(aspect) / 2) * DEG)
  return vis / h / DEG
}
