/** Colours used by deck.gl layers (RGBA) and the UI (hex). Keep in sync with index.css. */
import type { IncidentType, JamLevel } from '../api/types'

export type RGBA = [number, number, number, number]

export const SKY: RGBA = [34, 211, 238, 255]
export const SEA: RGBA = [45, 212, 191, 255]
export const ALERT: RGBA = [245, 158, 11, 255]
export const DANGER: RGBA = [239, 68, 68, 255]
export const CROSS: RGBA = [232, 121, 249, 255]

export const JAM_FILL: Record<JamLevel, RGBA> = {
  none: [34, 211, 238, 22],
  low: [250, 204, 21, 85],
  medium: [245, 158, 11, 150],
  high: [239, 68, 68, 190],
  no_data: [100, 116, 139, 120],
}

export const JAM_LINE: Record<JamLevel, RGBA> = {
  none: [34, 211, 238, 45],
  low: [250, 204, 21, 140],
  medium: [245, 158, 11, 220],
  high: [248, 113, 113, 255],
  no_data: [100, 116, 139, 90],
}

export const JAM_LABEL: Record<JamLevel, string> = {
  none: 'No interference (<2%)',
  low: 'Low (2–10%)',
  medium: 'Medium (10–30%)',
  high: 'High (>30%)',
  no_data: 'Too few aircraft',
}

export const INCIDENT_COLOR: Record<IncidentType, string> = {
  jamming: '#f59e0b',
  spoof_air: '#fb923c',
  spoof_sea: '#ef4444',
  cross_domain: '#e879f9',
  dark_ship: '#a78bfa',
  rendezvous: '#facc15',
  emergency: '#f43f5e',
}

export const INCIDENT_ICON: Record<IncidentType, string> = {
  jamming: '📡',
  spoof_air: '✈',
  spoof_sea: '⚓',
  cross_domain: '◆',
  dark_ship: '◐',
  rendezvous: '⇄',
  emergency: '✚',
}

export const INCIDENT_LABEL: Record<IncidentType, string> = {
  jamming: 'GPS interference',
  spoof_air: 'Air spoofing',
  spoof_sea: 'Sea spoofing',
  cross_domain: 'Air & sea confirmed',
  dark_ship: 'Dark ship',
  rendezvous: 'Rendezvous',
  emergency: 'Emergency',
}

export function hexToRgba(hex: string, alpha = 255): RGBA {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha]
}
