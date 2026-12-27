import { Vector3 } from 'three'

/** Globe maths. The Earth is a unit sphere; 1 unit = 6,371 km. */
export const DEG = Math.PI / 180
export const EARTH_KM = 6371
/** Altitudes are drawn 6x taller than life so a cruising airliner visibly floats above the map. */
export const ALT_EXAGGERATION = 6

export function latLonToVec3(lat: number, lon: number, r = 1, out = new Vector3()): Vector3 {
  const phi = (90 - lat) * DEG
  const theta = (lon + 180) * DEG
  const s = Math.sin(phi)
  return out.set(-r * s * Math.cos(theta), r * Math.cos(phi), r * s * Math.sin(theta))
}

export function vec3ToLatLon(v: Vector3): { lat: number; lon: number } {
  const r = v.length()
  const lat = 90 - Math.acos(Math.max(-1, Math.min(1, v.y / r))) / DEG
  let lon = Math.atan2(v.z, -v.x) / DEG - 180
  if (lon < -180) lon += 360
  return { lat, lon }
}

/** Unit vectors at a point on the globe: up (out of the ground), east and north. */
export function frameAt(lat: number, lon: number) {
  const la = lat * DEG
  const th = (lon + 180) * DEG
  const up = latLonToVec3(lat, lon, 1)
  const east = new Vector3(Math.sin(th), 0, Math.cos(th))
  const north = new Vector3(Math.sin(la) * Math.cos(th), Math.cos(la), -Math.sin(la) * Math.sin(th))
  return { up, east, north }
}

export const kmToUnits = (km: number) => km / EARTH_KM

/** Flight level (hundreds of feet) to globe units, exaggerated. */
export const flToUnits = (fl: number) => ((fl * 100 * 0.3048) / 1000 / EARTH_KM) * ALT_EXAGGERATION

/** Interpolate between two angles in degrees along the short way round. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = ((b - a) % 360 + 540) % 360 - 180
  if (d === -180) d = 180
  return a + d * t
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG
  const dLon = (lon2 - lon1) * DEG
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

/** Point `km` away from lat/lon on the given bearing (degrees clockwise from north). */
export function destination(lat: number, lon: number, bearingDeg: number, km: number): [number, number] {
  const d = km / EARTH_KM
  const b = bearingDeg * DEG
  const la1 = lat * DEG
  const lo1 = lon * DEG
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b))
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2))
  return [la2 / DEG, lo2 / DEG]
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
export const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t))
