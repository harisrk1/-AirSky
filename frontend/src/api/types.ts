/** Types shared with the backend API (keep in sync with backend/airsky/api). */

export type Mode = 'live' | 'replay' | 'mock'

export interface Health {
  status: string
  version: string
  mode: Mode
  uptime_s: number
}

export interface PublicConfig {
  mode: Mode
  bbox_lat_min: number
  bbox_lat_max: number
  bbox_lon_min: number
  bbox_lon_max: number
  h3_resolution: number
  jam_nic_threshold: number
  jam_nacp_threshold: number
  jam_window_minutes: number
  jam_min_aircraft: number
  jam_level_low: number
  jam_level_medium: number
  jam_level_high: number
  display_tz_name: string
  display_tz_offset_hours: number
  [key: string]: unknown
}

export interface SourceStatus {
  id: string
  name: string
  domain: 'air' | 'sea'
  state: 'starting' | 'online' | 'degraded' | 'offline' | 'disabled'
  detail: string
  last_ok: number | null
  synthetic: boolean
  [key: string]: unknown
}

export interface Status {
  mode: Mode
  now: number
  data_start: number | null
  data_end: number | null
  progress: { stage: string; fraction: number }
  sim_speed: number
  sources: SourceStatus[]
  open_incidents: number
}

export interface Aircraft {
  hex: string
  callsign: string
  type: string
  lat: number
  lon: number
  alt: number | null
  alt_geom: number | null
  gs: number | null
  track: number | null
  nic: number | null
  nac_p: number | null
  squawk: string
  ground: boolean
  degraded: boolean
  emergency: boolean
  ts: number
  source: string
}

export interface Ship {
  mmsi: number
  name: string
  ship_type: number | null
  type_label: string
  lat: number
  lon: number
  sog: number | null
  cog: number | null
  heading: number | null
  ts: number
  source: string
  flagged: string | null
}

export type JamLevel = 'none' | 'low' | 'medium' | 'high' | 'no_data'

export interface JamCell {
  h3: string
  total: number
  degraded: number
  ratio: number
  level: JamLevel
}

export interface JammingResponse {
  start: number
  end: number
  resolution: number
  counts: Record<JamLevel, number>
  cells: JamCell[]
}

export interface CoverageResponse {
  start: number
  end: number
  air: string[]
  sea: { h3: string; ships: number }[]
}

export type IncidentType =
  | 'jamming'
  | 'spoof_air'
  | 'spoof_sea'
  | 'cross_domain'
  | 'dark_ship'
  | 'rendezvous'
  | 'emergency'

export interface Entity {
  kind: 'aircraft' | 'ship'
  id: string | number
  label?: string
  [key: string]: unknown
}

export interface Incident {
  id: string
  type: IncidentType
  type_label: string
  domain: 'air' | 'sea' | 'both'
  status: 'open' | 'closed'
  start: number
  end: number
  updated: number
  lat: number
  lon: number
  h3_cell: string
  confidence: number
  title: string
  summary: string
  reasons: string[]
  entities: Entity[]
  cells: string[]
  related: string[]
  details: Record<string, unknown>
  synthetic: boolean
}

export interface IncidentDetail {
  incident: Incident
  tracks: { kind: 'aircraft' | 'ship'; id: string | number; points: [number, number, number, number][] }[]
  related: Incident[]
}

export interface TrackPoint {
  ts: number
  lat: number
  lon: number
  alt?: number | null
  alt_geom?: number | null
  gs?: number | null
  sog?: number | null
  nic?: number | null
  nac_p?: number | null
  squawk?: string
  degraded?: boolean
  flag?: string | null
}

export interface Track {
  kind: 'aircraft' | 'ship'
  id: string
  label: string
  type: string
  points: TrackPoint[]
  first_degraded: number | null
}
