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
